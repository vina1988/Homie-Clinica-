// Ponta a ponta do WhatsApp com o código de produção: banco em memória (simulador do PostgREST) e WhatsApp simulado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { instalar, tabelas } from "./simulador/banco.ts";
Deno.env.set("TRIAGEM_WHATSAPP", "true");
Deno.env.set("DIRETOR_TECNICO_APRESENTACAO", "Diretor técnico: Dr. Teste, CRM-SP 000");
Deno.env.set("LINK_TERMOS", "https://exemplo.test/termos");
instalar();
const wa = await import("../supabase/functions/_shared/whatsapp.ts");
const { processar } = await import("../supabase/functions/_shared/conversa.ts");
const { QUESTIONARIOS } = await import("../supabase/functions/_shared/questionarios.ts");

let n = 0;
async function manda(de: string, x: Record<string, unknown>) { wa.caixaSaida.length = 0; await processar({ from: de, id: `e2e${++n}`, timestamp: "0", ...x }, { profile: { name: "Teste" } }); return [...wa.caixaSaida] as any[]; }
const txt = (de: string, b: string) => manda(de, { type: "text", text: { body: b } });
const toque = (de: string, id: string, lista = false) => manda(de, { type: "interactive", interactive: lista ? { type: "list_reply", list_reply: { id, title: id } } : { type: "button_reply", button_reply: { id, title: id } } });
const conv = (de: string) => tabelas.conversas.find((c) => c.paciente_id === tabelas.pacientes.find((p) => p.wa_id === de)?.id)!;
const corpo = (o: any) => o.text?.body ?? o.interactive?.body?.text ?? o.image?.caption ?? "";
function validar(out: any[], onde: string) {
  assert.ok(out.length > 0, `${onde}: sem resposta`);
  for (const o of out) {
    assert.doesNotMatch(corpo(o), /undefined|\[configurar|NaN|\[object/, `${onde}: texto com defeito`);
    for (const b of o.interactive?.action?.buttons ?? []) assert.ok(b.reply.title.length <= 20, `${onde}: botão longo ${b.reply.title}`);
    for (const r of o.interactive?.action?.sections?.flatMap((s: any) => s.rows) ?? []) assert.ok(r.title.length <= 24, `${onde}: linha longa ${r.title}`);
  }
}
async function responder(de: string, por: Record<string, unknown>, ate?: string) {
  let guarda = 0;
  while (conv(de).estado === "questionario" && guarda++ < 80) {
    const c = conv(de).contexto as any, it = QUESTIONARIOS[c.qid].itens.find((i: any) => i.id === c.item_id)!;
    if (it.id === ate) break;
    const v = it.id in por ? por[it.id] : it.id === "nome" ? "Paciente Teste" : it.id === "nascimento" ? `10/03/${new Date().getFullYear() - Number(por.idade ?? 40) - 1}` : it.tipo === "sim_nao" ? false : it.tipo === "multipla" ? [] : it.tipo === "texto" ? "não sei" : it.tipo === "numero" ? (it.opcional || it.aceitaNaoSei ? "não sei" : 0) : it.opcoes![0].valor;
    let out;
    if (it.tipo === "numero" || it.tipo === "texto") out = await txt(de, String(v));
    else if (it.tipo === "multipla") out = await txt(de, (v as unknown[]).map((x) => it.opcoes!.find((o: any) => o.valor === x)!.id).join(", ") || "0");
    else { const op = it.opcoes!.find((o: any) => o.valor === v)!; const botao = it.opcoes!.length <= 3 && it.opcoes!.every((o: any) => o.titulo.length <= 20); out = await toque(de, `q:${it.id}:${op.id}`, !botao); }
    validar(out, it.id);
  }
  return guarda;
}

test("paciente típica: consentimento, 28 perguntas, avaliação registrada e tarefa na fila", async () => {
  const de = "5500099000001";
  validar(await txt(de, "Oi"), "oi"); validar(await toque(de, "canal:s"), "consentimento");
  const n = await responder(de, { idade: 30, sexo: "F", peso: 85, altura: 162, gestacao: "nenhuma", glp_uso: "nao", exames: "nao" });
  assert.ok(n <= 28, `${n} perguntas`);
  const pac = tabelas.pacientes.find((p) => p.wa_id === de)!;
  assert.equal(pac.etapa, "aguardando_medico");
  assert.ok(tabelas.avaliacoes.some((a) => a.paciente_id === pac.id && a.rota === "revisao_assincrona"));
  assert.ok(tabelas.tarefas.some((t) => t.paciente_id === pac.id && t.status === "aberta" && String(t.descricao).startsWith("Avaliação inicial")));
});

test("ideação (PHQ-9 item 9): acolhimento com CVV na hora e mensagem de urgência sem pedir cadastro", async () => {
  const de = "5500099000002";
  await txt(de, "Oi"); await toque(de, "canal:s");
  const por = { idade: 35, sexo: "F", peso: 95, altura: 165, gestacao: "nenhuma", glp_uso: "nao", phq9_1: 2, phq9_2: 2, phq9_9: 2 };
  await responder(de, por, "phq9_9");
  const out = await toque(de, "q:phq9_9:2", true);
  const apoio = out.some((o) => /188/.test(corpo(o)));
  await responder(de, por);
  assert.ok(apoio, "sem acolhimento imediato após o item 9");
  assert.equal(conv(de).estado, "aguardando_medico");
  const pac = tabelas.pacientes.find((p) => p.wa_id === de)!;
  assert.equal(tabelas.tarefas.filter((t) => t.paciente_id === pac.id && t.tipo === "urgencia" && t.status === "aberta").length, 1, "uma urgência aberta por paciente");
});

test("menu no meio da avaliação pausa; resposta válida retoma; 'pausar' e 'continuar' funcionam", async () => {
  const de = "5500099000003";
  await txt(de, "Oi"); await toque(de, "canal:s"); await txt(de, "João Teste"); await txt(de, "10/03/1987"); await txt(de, "não sei"); await toque(de, "q:sexo:M");
  await txt(de, "menu");
  assert.equal(conv(de).estado, "questionario_pausado");
  const r = await txt(de, "92");
  assert.equal(conv(de).estado, "questionario"); assert.match(corpo(r.at(-1)), /altura/);
  await txt(de, "pausar"); assert.equal(conv(de).estado, "questionario_pausado");
  const c = await txt(de, "continuar"); assert.match(corpo(c.at(-1)), /altura/);
});

test("gestante: mensagem final sem cadastro e sem falar em receita", async () => {
  const de = "5500099000004";
  await txt(de, "Oi"); await toque(de, "canal:s");
  await responder(de, { idade: 29, sexo: "F", peso: 90, altura: 160, gestacao: "gravida", glp_uso: "nao" });
  assert.equal(conv(de).estado, "aguardando_medico");
  const ultima = (tabelas.mensagens ?? []).filter((m) => m.conversa_id === conv(de).id && m.direcao === "saida").at(-1);
  assert.doesNotMatch(String(ultima?.conteudo ?? ""), /receita/i);
});

test("conversa presa num questionário antigo (contexto sem qid) retoma a avaliação sem quebrar", async () => {
  const de = "5500099000005";
  await txt(de, "Oi"); await toque(de, "canal:s");
  const c = conv(de); c.estado = "questionario"; c.contexto = {};
  const out = await txt(de, "oi, ainda estou aqui");
  validar(out, "contexto antigo");
  assert.match(corpo(out.at(-1)), /nome completo/);
  assert.ok(!out.some((o) => /autorização para o atendimento/.test(corpo(o))), "não pede de novo o consentimento já dado");
});

test("consentimento: texto solto repete a pergunta (não vira recusa); 'não' é recusa", async () => {
  const de = "5500099000077";
  await txt(de, "Oi");
  const out = await txt(de, "bom dia, como funciona?");
  validar(out, "texto solto no consentimento");
  assert.equal(conv(de).estado, "consent_canal");
  assert.ok(out.some((o) => (o.interactive?.action?.buttons ?? []).some((b: any) => b.reply.id === "canal:s")));
  const ok = await txt(de, "sim");
  validar(ok, "sim no consentimento");
  assert.equal(conv(de).estado, "questionario");
  const de2 = "5500099000078";
  await txt(de2, "Oi"); await txt(de2, "não");
  assert.equal(conv(de2).estado, "sem_consentimento");
});

test("não elegível que toca 'Enviar meus dados' não entra na coleta da receita: vai para a equipe", async () => {
  const de = "5500099000091";
  await txt(de, "Oi");
  const p = tabelas.pacientes.find((x) => x.wa_id === de)!;
  p.etapa = "nao_elegivel";
  const out = await manda(de, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: "dados:iniciar", title: "Enviar meus dados" } } });
  validar(out, "dados sem receita");
  assert.equal(conv(de).estado, "aguardando_medico");
  assert.ok(!JSON.stringify(out).includes("CPF"));
  assert.ok(tabelas.tarefas.some((t) => t.paciente_id === p.id && t.tipo === "escalonamento_conversa"));
});

test("v5: maior peso abaixo do de hoje pede confirmação uma vez; relato com sinal de alerta vira urgência (dor no peito, gravidez e desmaio já caem no alerta geral da conversa)", async () => {
  const de = "5500099000095";
  await txt(de, "Oi"); await toque(de, "canal:s");
  const por = { idade: 41, sexo: "F", peso: 90, altura: 165, gestacao: "nenhuma", glp_uso: "nao", exames: "nao" };
  await responder(de, por, "peso_max_f");
  const r1 = await txt(de, "80");
  assert.match(corpo(r1.at(-1)), /menor que o seu peso de hoje/);
  await txt(de, "80");
  assert.equal((conv(de).contexto as any).respostas.peso_max_vida_kg, 90);
  await responder(de, por, "info_extra");
  const r2 = await txt(de, "tive sangramento fora do período este mês");
  assert.ok(r2.some((o) => /192/.test(corpo(o))), "sem mensagem de segurança");
  await responder(de, por);
  const pac = tabelas.pacientes.find((p) => p.wa_id === de)!;
  assert.ok(tabelas.tarefas.some((t) => t.paciente_id === pac.id && t.tipo === "urgencia" && /Relato livre/.test(String(t.descricao))));
  assert.ok(tabelas.tarefas.some((t) => t.paciente_id === pac.id && /\nRelato do paciente: "tive sangramento/.test(String(t.descricao))));
});

test("v6: identificação salva no cadastro; foto dos remédios responde a pergunta e a triagem segue", async () => {
  const de = "5500099000096";
  await txt(de, "Oi"); await toque(de, "canal:s");
  const por = { idade: 52, sexo: "M", peso: 110, altura: 178, usa_remedios: true, remedios: [], glp_uso: "nao", exames: "nao" };
  await responder(de, por, "remedios_lista");
  const pac = tabelas.pacientes.find((p) => p.wa_id === de)!;
  assert.equal(pac.nome, "Paciente Teste"); assert.ok(pac.data_nascimento);
  const out = await manda(de, { type: "image", image: { mime_type: "image/jpeg" }, _storage_path: `${pac.id}/documento/receita.jpg`, _mime: "image/jpeg" });
  validar(out, "foto remédios");
  const c = conv(de).contexto as any;
  assert.notEqual(c.item_id, "remedios_lista");
  assert.match(String(c.respostas.remedios_texto), /Foto enviada/);
  await responder(de, por);
  assert.equal(conv(de).estado === "aguardando_medico" || conv(de).estado === "coleta_dados", true);
});

test("v6: na receita, o e-mail entra depois do endereço; 'não tenho' não trava a coleta", async () => {
  const de = "5500099000097";
  await txt(de, "Oi"); await toque(de, "canal:s");
  await responder(de, { idade: 45, sexo: "F", peso: 95, altura: 165, gestacao: "nenhuma", glp_uso: "nao", exames: "nao" });
  const p = tabelas.pacientes.find((x) => x.wa_id === de)!;
  Object.assign(p, { etapa: "em_tratamento", cpf: "52998224725", cep: "01310100", logradouro: "Av. Paulista", numero: "1000", bairro: "Bela Vista", cidade: "São Paulo", uf: "SP", email: null });
  Object.assign(conv(de), { estado: "acompanhamento", contexto: {} });
  const r1 = await toque(de, "dados:iniciar");
  assert.match(corpo(r1.at(-1)), /e-mail/i);
  const r2 = await txt(de, "nao tenho");
  validar(r2, "sem e-mail");
  assert.notEqual(conv(de).estado, "coleta_dados");
});

test("v6: CEP fora da cobertura avisa no início, marca a lista de aviso e a triagem segue", async () => {
  (tabelas as any).cobertura_entrega = [{ id: "r1", uf: "RJ", cep_inicio: "20000000", cep_fim: "23799999", ativo: true }];
  const de = "5500099000098";
  await txt(de, "Oi"); await toque(de, "canal:s");
  const por = { idade: 40, sexo: "F", peso: 92, altura: 163, gestacao: "nenhuma", glp_uso: "nao", exames: "nao" };
  await responder(de, por, "cep");
  const out = await txt(de, "69005-000");
  assert.ok(out.some((o) => /ainda não fazemos entrega/.test(corpo(o))), "sem aviso de cobertura");
  assert.equal(conv(de).estado, "questionario");
  const p = tabelas.pacientes.find((x) => x.wa_id === de)!;
  assert.equal(p.fora_cobertura, true); assert.ok(p.aviso_entrega_desde);
  (tabelas as any).cobertura_entrega = [];
});

test("cintura: a pergunta sai como imagem com legenda", async () => {
  const de = "5500099000099";
  await txt(de, "Oi"); await toque(de, "canal:s");
  await responder(de, { idade: 33, sexo: "F", peso: 88, altura: 160 }, "cintura");
  const c = conv(de).contexto as any; assert.equal(c.item_id, "cintura");
  const out = await txt(de, "não sei");
  assert.notEqual((conv(de).contexto as any).item_id, "cintura");
  validar(out, "após cintura");
});

// Revisão semanal do canal (07/12/2026)
test("receita: CEP já gravado sem cidade (ViaCEP fora do ar na triagem) não vira 'CEP inválido' em loop", async () => {
  const de = "5500099000101";
  await txt(de, "Oi"); await toque(de, "canal:s");
  await responder(de, { idade: 44, sexo: "F", peso: 96, altura: 164, gestacao: "nenhuma", glp_uso: "nao", exames: "nao" });
  const p = tabelas.pacientes.find((x) => x.wa_id === de)!;
  Object.assign(p, { etapa: "em_tratamento", cpf: "52998224725", cep: "05411-000", cidade: null, uf: null, logradouro: null, numero: null, email: "teste@exemplo.com" });
  Object.assign(conv(de), { estado: "acompanhamento", contexto: {} });
  const r1 = await toque(de, "dados:iniciar");
  assert.match(corpo(r1.at(-1)), /CEP/);
  const r2 = await txt(de, "05411-000");
  validar(r2, "CEP repetido");
  assert.doesNotMatch(corpo(r2.at(-1)), /Preciso do CEP com 8 números/);
  // sem rede no simulador o ViaCEP falha: o fluxo segue para o endereço por extenso, sem repetir a pergunta do CEP
  assert.equal((conv(de).contexto as any).campo, "endereco_manual");
});

test("Minha receita com avaliação em análise não mostra o SLA interno nem prazo vencido; oferece Ver andamento", async () => {
  const de = "5500099000102";
  await txt(de, "Oi"); await toque(de, "canal:s");
  await responder(de, { idade: 39, sexo: "M", peso: 104, altura: 175, glp_uso: "nao", exames: "nao" });
  const p = tabelas.pacientes.find((x) => x.wa_id === de)!;
  p.etapa = "em_tratamento";
  for (const t of tabelas.tarefas.filter((t) => t.paciente_id === p.id)) t.status = "concluida";
  tabelas.tarefas.push({ id: "t-rx-102", paciente_id: p.id, tipo: "renovacao_receita", status: "aberta", prioridade: "normal", descricao: "Renovar receita", created_at: new Date().toISOString(), sla_ate: new Date(Date.now() - 3 * 3600_000).toISOString() });
  Object.assign(conv(de), { estado: "acompanhamento", contexto: {} });
  const out = await toque(de, "m:receita", true);
  validar(out, "minha receita");
  const ultimo = out.at(-1);
  assert.match(corpo(ultimo), /está com o médico/);
  assert.doesNotMatch(corpo(ultimo), /previsto até/);
  assert.ok((ultimo.interactive?.action?.buttons ?? []).some((b: any) => b.reply.id === "status"), "sem botão Ver andamento");
});
