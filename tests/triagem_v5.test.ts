// Triagem v5: maior peso logo após a altura; fechamento com autoavaliação (PNS), relato livre e motivação
import { test } from "node:test";
import assert from "node:assert/strict";
import { TRIAGEM_INICIAL, COMPLEMENTO_PERFIL, interpretar, respondido, itensFaltantes, proximoItem, relatoLivre, ALERTA_RELATO } from "../supabase/functions/_shared/questionarios.ts";
import { descricaoAvaliacao } from "../supabase/functions/_shared/fluxo.ts";

const ids = TRIAGEM_INICIAL.itens.map((i) => i.id);
const item = (id: string) => TRIAGEM_INICIAL.itens.find((i) => i.id === id)!;

test("versão 5 e ordem: peso, altura, maior peso; exames e depois autoavaliação, relato e motivação no fim", () => {
  assert.ok(TRIAGEM_INICIAL.versao >= 5);
  assert.deepEqual(ids.slice(ids.indexOf("peso"), ids.indexOf("peso") + 4), ["peso", "altura", "peso_max_f", "peso_max_m"]);
  assert.deepEqual(ids.slice(-4), ["exames", "saude_auto", "info_extra", "objetivo"]);
  assert.ok(!item("exames").texto.startsWith("Última pergunta"));
});

test("maior peso é obrigatório para todos (inclusive quem veio do site), mas aceita não sei", () => {
  const site = { idade: 40, sexo: "F", peso_kg: 90, altura_cm: 165 };
  assert.ok(itensFaltantes(TRIAGEM_INICIAL, site).some((i) => i.id === "peso_max_f"));
  assert.ok(!itensFaltantes(TRIAGEM_INICIAL, site).some((i) => i.id === "peso_max_m"));
  assert.equal(interpretar(item("peso_max_f"), "não sei"), null);
  assert.ok(respondido(item("peso_max_f"), { peso_max_vida_kg: null }));
  for (const id of ["saude_auto", "info_extra", "objetivo"]) assert.ok(itensFaltantes(TRIAGEM_INICIAL, site).some((i) => i.id === id), id);
});

test("autoavaliação no modelo da PNS/IBGE: 5 opções", () => {
  assert.deepEqual(item("saude_auto").opcoes!.map((o) => o.titulo), ["Muito boa", "Boa", "Regular", "Ruim", "Muito ruim"]);
});

test("complemento pula maior peso e motivação já respondidos na triagem", () => {
  const resp = { sexo: "M", idade: 50, peso_max_vida_kg: 120, estilo: { objetivo: "saúde" } };
  let i = proximoItem(COMPLEMENTO_PERFIL, -1, resp); const vistos: string[] = [];
  while (i >= 0) { vistos.push(COMPLEMENTO_PERFIL.itens[i].id); i = proximoItem(COMPLEMENTO_PERFIL, i, resp); }
  assert.ok(!vistos.includes("peso_max_m") && !vistos.includes("objetivo"));
});

test("relato livre: 'não' é descartado; sinal de alerta é detectado", () => {
  for (const t of ["não", "Nao.", "nada", "nenhuma", "não tenho"]) assert.equal(relatoLivre(t), null, t);
  assert.equal(relatoLivre("tenho enxaqueca"), "tenho enxaqueca");
  for (const t of ["às vezes sinto dor no peito", "fico com falta de ar", "acho que estou grávida", "desmaiei semana passada"]) assert.ok(ALERTA_RELATO.test(t), t);
  assert.ok(!ALERTA_RELATO.test("tenho enxaqueca"));
});

test("tarefa do médico mostra autoavaliação e o relato em linha própria", () => {
  const r = { rota: "revisao_assincrona", imc: 33.1, flags: [], desvios: [], salvaguardas_bloqueantes: [] };
  const d = descricaoAvaliacao(r, { saude_autoavaliacao: "regular", info_adicional: "tenho enxaqueca" });
  assert.ok(d.startsWith("Avaliação inicial:"));
  assert.ok(d.includes("Saúde autoavaliada: regular."));
  assert.ok(d.includes('\nRelato do paciente: "tenho enxaqueca"'));
  assert.ok(!descricaoAvaliacao(r, { info_adicional: "não" }).includes("Relato"));
});

import { lerNome, lerNascimento, idadeEm, registrarResposta } from "../supabase/functions/_shared/questionarios.ts";
import { historicoDaTriagem } from "../supabase/functions/_shared/prontuario.ts";

test("v6: nome completo e data de nascimento abrem a triagem; idade passa a ser calculada", () => {
  assert.deepEqual(ids.slice(0, 4), ["nome", "nascimento", "cep", "sexo"]);
  assert.ok(!ids.includes("idade"), "idade sai: é calculada pela data de nascimento");
  assert.equal(lerNome("Maria"), null); assert.equal(lerNome("Maria 2 Silva"), null); assert.equal(lerNome("  Maria   da Silva "), "Maria da Silva");
  assert.equal(lerNascimento("31/02/1990"), null); assert.equal(lerNascimento("10/03/1987"), "1987-03-10");
  const hoje = new Date(Date.UTC(2026, 11, 2));
  assert.equal(idadeEm("1990-12-19", hoje), 35); assert.equal(idadeEm("1990-12-01", hoje), 36);
  assert.ok(lerNascimento(`01/01/${new Date().getFullYear() - 15}`), "menor é aceito na leitura: o motor bloqueia com mensagem própria");
  const r: Record<string, unknown> = {}; registrarResposta(item("nascimento"), r, "1987-03-10");
  assert.equal(typeof r.idade, "number");
});

test("v6: remédios em texto livre só para quem usa; viram itens a confirmar no histórico", () => {
  const it = item("remedios_lista");
  assert.deepEqual(it.condicao, [{ campo: "usa_remedios", op: "eq", valor: true }]);
  assert.ok(!/prefer/i.test(it.texto));
  const h = historicoDaTriagem({ remedios_texto: "losartana 50 mg 1x ao dia, metformina 850 mg (2x ao dia); sinvastatina 20 mg" } as any).filter((x) => /a confirmar/.test(x.descricao));
  assert.equal(h.length, 3);
});

import { cobre } from "../supabase/functions/_shared/cobertura.ts";
test("cobertura: sem regra = Brasil todo; UF inteira; faixa de CEP; regra inativa não conta", () => {
  assert.ok(cobre([], "69000000", "AM"));
  const r = [{ uf: "SP", cep_inicio: null, cep_fim: null }, { uf: "RJ", cep_inicio: "20000000", cep_fim: "23799999" }];
  assert.ok(cobre(r, "01310100", "SP")); assert.ok(cobre(r, "22041001", "RJ")); assert.ok(!cobre(r, "24000000", "RJ")); assert.ok(!cobre(r, "69000000", "AM"));
  assert.ok(cobre([{ uf: "SP", cep_inicio: null, cep_fim: null, ativo: false }], "69000000", "AM"));
});

test("textos revisados: gestação com descrição, lista de situações (inclui cirurgia), remédios; AUDIT-C no histórico por sexo", () => {
  const g = item("gestacao").opcoes!;
  assert.ok(g.every((o) => o.titulo.length <= 24));
  assert.equal(g.find((o) => o.id === "gravida")!.descricao, "ou acho que posso estar");
  assert.match(item("doencas").texto, /^Quais destas situações você tem ou já teve\? Considere só o que um médico confirmou\./);
  assert.match(item("usa_remedios").texto, /Vitaminas não precisam entrar/);
  const f = historicoDaTriagem({ sexo: "F", auditc: [1, 1, 1] } as any).find((x) => /AUDIT-C/.test(x.descricao))!;
  const m = historicoDaTriagem({ sexo: "M", auditc: [1, 1, 1] } as any).find((x) => /AUDIT-C/.test(x.descricao))!;
  assert.match(f.descricao, /uso de risco/); assert.doesNotMatch(m.descricao, /uso de risco/);
});

test("cintura entra na triagem com imagem de orientação, aceita não sei e aparece na tarefa com cintura/altura", () => {
  const it = item("cintura");
  assert.ok(ids.indexOf("cintura") === ids.indexOf("peso_max_m") + 1);
  assert.match(it.imagem!, /\/img\/medir-cintura\.png$/);
  assert.ok(it.aceitaNaoSei && !it.opcional);
  const r = { rota: "revisao_assincrona", imc: 31, flags: [], desvios: [], salvaguardas_bloqueantes: [] };
  assert.ok(descricaoAvaliacao(r, { cintura_cm: 98, altura_cm: 165 }).includes("Cintura 98 cm (cintura/altura 0,59, acima de 0,5)."));
});
