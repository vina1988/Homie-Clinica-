// Recepção de avaliações vindas de fora do WhatsApp:
//  - questionário de parceiro encaminhador (intake-site assinada, canal "bolt") e protótipo;
//  - landing da Homie (intake-landing, formato "landing"), que já manda o canal conferido, o código HM e
//    enviar_boas_vindas: false (o paciente abre a conversa pelo botão, sem modelo pago da Meta).
import { db, horasDepois } from "./db.ts";
import * as wa from "./whatsapp.ts";
import { mapearSite } from "./mapa-site.ts";
import { TRIAGEM_INICIAL, itensFaltantes } from "./questionarios.ts";
import { registrarAvaliacaoInicial } from "./fluxo.ts";
import { MARCA } from "./marca.ts";
import { validarCPF, normalizarNascimento } from "./receita.ts";
import { mapearRespostasLanding } from "./mapa-landing.ts";

export interface Canal { codigo: string; nome: string; tipo: string; nome_exibicao?: string | null; mostrar_nome?: boolean }

const DT = MARCA.diretorTecnico;

// deno-lint-ignore no-explicit-any
export async function receberSite(b: any, canal: Canal): Promise<{ status: number; body: Record<string, unknown> }> {
  const landing = b.formato === "landing";
  const enviarBoasVindas = b.enviar_boas_vindas !== false;
  // Consentimentos nos dois formatos (parceiro e landing). Na landing, a caixa de telemedicina inclui o uso de IA (versão site-v1-2026-12).
  const cb = b.consentimentos ?? {};
  const c = {
    lgpd_dados_saude: !!(cb.lgpd_dados_saude ?? cb.lgpd_saude),
    comunicacao_whatsapp: !!(cb.comunicacao_whatsapp ?? cb.whatsapp_optin),
    telessaude: !!(cb.telessaude ?? cb.telemedicina),
    uso_ia: !!(cb.uso_ia ?? (landing ? cb.telemedicina : false)),
    termos: !!cb.termos,
    versao: cb.versao_termos ?? cb.versao ?? null,
    aceito_em: cb.aceito_em ?? cb.coletado_em ?? null,
    ip: cb.ip ?? null,
  };
  if (!c.lgpd_dados_saude) return { status: 422, body: { erro: "consentimento LGPD é obrigatório" } };
  // Opt-in de WhatsApp só é exigido quando a clínica inicia a conversa (modelo de boas-vindas)
  if (enviarBoasVindas && !c.comunicacao_whatsapp) return { status: 422, body: { erro: "opt-in de WhatsApp é obrigatório para a clínica iniciar a conversa" } };
  const waId = String(b.telefone ?? "").replace(/\D/g, "");
  if (waId.length < 12) return { status: 422, body: { erro: "telefone inválido (use DDI+DDD+número)" } };

  const s = db();
  // A origem é gravada só na primeira entrada: quem já era paciente (direto ou de outro parceiro) mantém a origem original.
  const { data: existente } = await s.from("pacientes").select("id, canal").eq("wa_id", waId).maybeSingle();
  const { data: pac, error } = await s.from("pacientes").upsert({
    wa_id: waId, nome: b.nome ?? null, email: b.email ?? null, data_nascimento: b.data_nascimento ?? (b.nascimento ? normalizarNascimento(String(b.nascimento)) : null), etapa: "triagem",
    ...(validarCPF(b.cpf) ? { cpf: validarCPF(b.cpf) } : {}),
    ...(existente ? {} : { canal: canal.codigo, codigo_encaminhamento: b.origem_codigo ?? b.lead_id ?? null, encaminhado_em: new Date().toISOString() }),
  }, { onConflict: "wa_id" }).select().single();
  if (error) return { status: 400, body: { erro: error.message } };
  if (existente && existente.canal !== canal.codigo) {
    await s.from("auditoria").insert({ acao: "ENCAMINHAMENTO_DE_PACIENTE_JA_CADASTRADO", tabela: "pacientes", registro_id: pac.id, dados: { canal_original: existente.canal, canal_novo: canal.codigo, lead_id: b.lead_id } });
  }

  // Consentimentos coletados no site (evidência: versão, data, IP, lead)
  const evid = { canal: canal.codigo, lead_id: b.lead_id ?? null, origem_codigo: b.origem_codigo ?? null, aceito_em: c.aceito_em, ip: c.ip, coletado_por: landing ? "landing" : "parceiro",
    ...(landing ? { nota_ia: "consentimento de IA na mesma caixa de telemedicina (landing); a recusa da IA é oferecida no WhatsApp" } : {}) };
  const tipos: [string, boolean][] = [["lgpd_dados_saude", c.lgpd_dados_saude], ["comunicacao_whatsapp", c.comunicacao_whatsapp], ["telessaude", c.telessaude], ["uso_ia", c.uso_ia]];
  await s.from("consentimentos").insert(tipos.filter(([, v]) => v).map(([tipo, aceito]) => ({ paciente_id: pac.id, tipo, aceito, versao_termo: c.versao ?? canal.codigo, canal: canal.codigo, evidencia: evid })));

  // Atribuição: entrada de parceiro encaminhador também vira uma origem (métricas por encaminhador, isoladas por canal)
  if (!b.origem_codigo) {
    await s.from("origens").insert({ tipo: "parceiro_intake", canal: canal.codigo, parceiro: canal.codigo, campanha: b.campanha ?? null, paciente_id: pac.id, wa_id: waId, vinculado_em: new Date().toISOString() });
  }

  // Respostas do site → motor. Preferência de remédio fica isolada e não chega ao motor nem ao médico.
  const doSite = landing
    ? (() => { const m = mapearRespostasLanding(b.respostas ?? {}); return { respostas: m.respostas, bloqueados: {} as Record<string, unknown>, comerciais: {} as Record<string, unknown>, naoMapeados: [m.extras], revisar: m.revisar }; })()
    : mapearSite(b.respostas ?? {});
  const { respostas, bloqueados, comerciais, naoMapeados, revisar } = doSite;
  if (pac.data_nascimento && respostas.idade === undefined) {
    respostas.idade = Math.floor((Date.now() - new Date(pac.data_nascimento).getTime()) / (365.25 * 86400000));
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

  // Landing: o paciente abre a conversa pelo botão com o código HM; a clínica não inicia (sem modelo pago)
  if (!enviarBoasVindas) return { status: 200, body: { paciente_id: pac.id, itens_faltantes: faltam.map((i) => i.id), avaliacao: resultado } };

  // Mensagem iniciada pela empresa: só com template aprovado (opt-in coletado no site)
  const primeiro = (b.nome ?? "").split(" ")[0] || "tudo bem";
  // Texto neutro: clínica independente, sem nome de parceiro, farmácia ou medicamento (modelo boas_vindas_site, a aprovar na Meta).
  const texto = `Olá, ${primeiro}! Recebemos seu encaminhamento e a ${MARCA.nome}, clínica independente, vai seguir seu acompanhamento por aqui. ${DT}. Usamos um assistente com IA para organizar as perguntas; as decisões clínicas são sempre de um médico.`;
  const r = wa.MODO_SIMULACAO || waId.startsWith("55000")
    ? await wa.botoes(waId, `[Template boas_vindas_site] ${texto}`, [{ id: "continuar", titulo: "Continuar" }])
    : await wa.template(waId, "boas_vindas_site", [primeiro, DT]);
  await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: `[template boas_vindas_site] ${primeiro} · ${canal.codigo}`, payload: r.body ?? null, tipo: String(r.body?.type ?? "template") });
  if (r.erro) await s.from("tarefas").insert({ paciente_id: pac.id, tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: `Falha ao enviar boas-vindas pelo WhatsApp: ${r.erro}` });

  return { status: 200, body: { paciente_id: pac.id, itens_faltantes: faltam.map((i) => i.id), avaliacao: resultado } };
}
