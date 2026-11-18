// Recepção do questionário de um parceiro (usada pela função intake-site e pelo protótipo).
import { db, horasDepois } from "./db.ts";
import * as wa from "./whatsapp.ts";
import { mapearSite } from "./mapa-site.ts";
import { TRIAGEM_INICIAL, itensFaltantes } from "./questionarios.ts";
import { registrarAvaliacaoInicial } from "./fluxo.ts";
import { MARCA } from "./marca.ts";
import { validarCPF } from "./receita.ts";

export interface Canal { codigo: string; nome: string; tipo: string; nome_exibicao?: string | null; mostrar_nome?: boolean }

const DT = MARCA.diretorTecnico;

// deno-lint-ignore no-explicit-any
export async function receberSite(b: any, canal: Canal): Promise<{ status: number; body: Record<string, unknown> }> {
  const c = b.consentimentos ?? {};
  if (!c.lgpd_dados_saude || !c.comunicacao_whatsapp) return { status: 422, body: { erro: "consentimento LGPD e opt-in de WhatsApp são obrigatórios" } };
  const waId = String(b.telefone ?? "").replace(/\D/g, "");
  if (waId.length < 12) return { status: 422, body: { erro: "telefone inválido (use DDI+DDD+número)" } };

  const s = db();
  // A origem é gravada só na primeira entrada: quem já era paciente (direto ou de outro parceiro) mantém a origem original.
  const { data: existente } = await s.from("pacientes").select("id, canal").eq("wa_id", waId).maybeSingle();
  const { data: pac, error } = await s.from("pacientes").upsert({
    wa_id: waId, nome: b.nome ?? null, email: b.email ?? null, data_nascimento: b.data_nascimento ?? null, etapa: "triagem",
    ...(validarCPF(b.cpf) ? { cpf: validarCPF(b.cpf) } : {}),
    ...(existente ? {} : { canal: canal.codigo, codigo_encaminhamento: b.lead_id ?? null, encaminhado_em: new Date().toISOString() }),
  }, { onConflict: "wa_id" }).select().single();
  if (error) return { status: 400, body: { erro: error.message } };
  if (existente && existente.canal !== canal.codigo) {
    await s.from("auditoria").insert({ acao: "ENCAMINHAMENTO_DE_PACIENTE_JA_CADASTRADO", tabela: "pacientes", registro_id: pac.id, dados: { canal_original: existente.canal, canal_novo: canal.codigo, lead_id: b.lead_id } });
  }

  // Consentimentos coletados no site (evidência: versão, data, IP, lead)
  const evid = { canal: canal.codigo, lead_id: b.lead_id, aceito_em: c.aceito_em, ip: c.ip };
  const tipos: [string, boolean][] = [["lgpd_dados_saude", !!c.lgpd_dados_saude], ["comunicacao_whatsapp", !!c.comunicacao_whatsapp], ["telessaude", !!c.telessaude], ["uso_ia", !!c.uso_ia]];
  await s.from("consentimentos").insert(tipos.filter(([, v]) => v).map(([tipo, aceito]) => ({ paciente_id: pac.id, tipo, aceito, versao_termo: c.versao_termos ?? canal.codigo, canal: canal.codigo, evidencia: evid })));

  // Respostas do site → motor. Preferência de remédio fica isolada e não chega ao motor nem ao médico.
  const { respostas, bloqueados, comerciais, naoMapeados, revisar } = mapearSite(b.respostas ?? {});
  if (b.data_nascimento && respostas.idade === undefined) {
    respostas.idade = Math.floor((Date.now() - new Date(b.data_nascimento).getTime()) / (365.25 * 86400000));
  }
  const { data: resp } = await s.from("respostas_questionario").insert({
    paciente_id: pac.id, questionario_id: TRIAGEM_INICIAL.id, questionario_versao: TRIAGEM_INICIAL.versao,
    respostas: { ...respostas, _origem: canal.codigo, _lead_id: b.lead_id, _site_nao_mapeado: naoMapeados, _site_bloqueado_auditoria: Object.keys(bloqueados), _revisar_texto_livre: revisar },
  }).select().single();
  if (Object.keys(bloqueados).length) {
    await s.from("auditoria").insert({ acao: "SITE_COLETOU_PREFERENCIA_DE_FARMACO", tabela: "respostas_questionario", registro_id: resp.id, dados: { campos: Object.keys(bloqueados) } });
  }
  // Compra aprovada antes da avaliação médica: registrado para auditoria regulatória (não chega ao médico).
  if (/approved|aprovad|paid|pago/i.test(String(comerciais.purchase_status ?? ""))) {
    await s.from("auditoria").insert({ acao: "PARCEIRO_COMPRA_ANTES_DA_AVALIACAO", tabela: "respostas_questionario", registro_id: resp.id, dados: { canal: canal.codigo, status: comerciais.purchase_status, oferta_isolada: Object.keys(bloqueados).length > 0 } });
  }
  // Texto livre ou histórico preenchido no quiz: o médico precisa ler antes de decidir.
  if (revisar.length) {
    const grave = revisar.some((x) => x.grave);
    await s.from("tarefas").insert({ paciente_id: pac.id, tipo: "revisao_assincrona", prioridade: grave ? "alta" : "normal", sla_ate: horasDepois(grave ? 12 : 24),
      descricao: `Revisar respostas abertas do questionário do parceiro${grave ? " (cita condição de bloqueio)" : ""}: ` + revisar.map((x) => `${x.rotulo}: "${x.valor}"`).join(" · ") });
  }

  const faltam = itensFaltantes(TRIAGEM_INICIAL, respostas);
  let { data: conv } = await s.from("conversas").select("*").eq("paciente_id", pac.id).maybeSingle();
  if (!conv) ({ data: conv } = await s.from("conversas").insert({ paciente_id: pac.id }).select().single());

  let resultado = null;
  if (!faltam.length) {
    // Questionário do site completo: o médico já pode revisar. O WhatsApp só confirma o canal.
    const reg = await registrarAvaliacaoInicial(s, pac.id, resp.id, respostas);
    resultado = { rota: reg.resultado.rota, avaliacao_id: reg.avaliacaoId };
    await s.from("conversas").update({ estado: "aguardando_medico", contexto: {} }).eq("id", conv.id);
  } else {
    await s.from("conversas").update({ estado: "boas_vindas_site", contexto: { qid: TRIAGEM_INICIAL.id, resposta_id: resp.id, respostas, tentativas: 0 } }).eq("id", conv.id);
  }

  // Mensagem iniciada pela empresa: só com template aprovado (opt-in coletado no site)
  const primeiro = (b.nome ?? "").split(" ")[0] || "tudo bem";
  // O nome do parceiro só aparece se o contrato de parceria permitir (clinica.canais.mostrar_nome).
  const origem = canal.mostrar_nome ? (canal.nome_exibicao || canal.nome) : "nosso parceiro";
  const r = wa.MODO_SIMULACAO || waId.startsWith("55000")
    ? await wa.botoes(waId, `[Template boas_vindas_parceiro] Olá, ${primeiro}! Aqui é a ${MARCA.nome}, clínica responsável pelo seu acompanhamento de saúde. Recebemos a avaliação que você preencheu com ${origem} e vamos seguir por aqui. ${DT}. Usamos um assistente com IA para organizar as perguntas; as decisões clínicas são sempre da equipe de saúde.`, [{ id: "continuar", titulo: "Continuar" }])
    : await wa.template(waId, "boas_vindas_parceiro", [primeiro, origem, DT]);
  await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: `[template boas_vindas_parceiro] ${primeiro} · ${canal.codigo}`, payload: r.body ?? null, tipo: String(r.body?.type ?? "template") });
  if (r.erro) await s.from("tarefas").insert({ paciente_id: pac.id, tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: `Falha ao enviar boas-vindas pelo WhatsApp: ${r.erro}` });

  return { status: 200, body: { paciente_id: pac.id, itens_faltantes: faltam.map((i) => i.id), avaliacao: resultado } };
}
