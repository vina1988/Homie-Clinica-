import { SALVAGUARDA_TEXTO } from "./politica.ts";
// Passos de fluxo compartilhados entre o webhook do WhatsApp e a entrada pelo site.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { horasDepois } from "./db.ts";
import { avaliarInicial, type Respostas } from "./engine.ts";
import { relatoLivre } from "./questionarios.ts";

const TIPO_TAREFA: Record<string, string> = {
  urgencia: "urgencia", consulta_sincrona: "teleconsulta", revisao_assincrona: "revisao_assincrona",
  bloqueado: "revisao_assincrona", nao_elegivel: "revisao_assincrona",
};

/** Roda o motor (N1–N6), grava a avaliação, abre a tarefa na fila e devolve a mensagem ao paciente. */
// deno-lint-ignore no-explicit-any
export async function registrarAvaliacaoInicial(s: SupabaseClient<any, any, any>, pacienteId: string, respostaId: string, respostas: Record<string, unknown>) {
  // Bloco de caneta atual (WhatsApp) → campos do motor, sem sobrescrever o que veio do site
  const g = respostas.glp1 as { uso?: string; produto?: string; receitada?: boolean } | undefined;
  if (g?.uso) {
    const usa = g.uso === "atual" || g.uso === "recente";
    const semReceita = usa && (g.receitada === false || g.produto === "manipulado");
    if (respostas.usa_outro_glp1_prescrito === undefined) respostas.usa_outro_glp1_prescrito = usa && !semReceita;
    if (respostas.usa_glp1_sem_prescricao === undefined) respostas.usa_glp1_sem_prescricao = semReceita;
  }
  const r = avaliarInicial(respostas as unknown as Respostas);
  await s.from("respostas_questionario").update({ status: "concluido", concluido_em: new Date().toISOString(), escores: r.escores, respostas }).eq("id", respostaId);
  await s.from("medidas").insert({ paciente_id: pacienteId, tipo: "peso", valor: respostas.peso_kg, unidade: "kg" });
  if (respostas.cintura_cm) await s.from("medidas").insert({ paciente_id: pacienteId, tipo: "cintura", valor: respostas.cintura_cm, unidade: "cm" });
  const { data: av } = await s.from("avaliacoes").insert({
    paciente_id: pacienteId, resposta_id: respostaId, tipo: "inicial", versao_protocolo: r.versao_protocolo, imc: r.imc,
    rota: r.rota, prioridade: r.prioridade, nos: r.nos, flags: r.flags, escores: r.escores, cenarios: r.cenarios,
    sugestao_para_medico: r.sugestao_para_medico, plano_multidisciplinar: r.plano_multidisciplinar,
    desvios: r.desvios, salvaguardas_bloqueantes: r.salvaguardas_bloqueantes, politica_versao: r.politica_versao,
  }).select().single();
  // Nova avaliação substitui a anterior ainda aberta: a fila mostra uma revisão por paciente.
  await s.from("tarefas").update({ status: "cancelada", concluida_em: new Date().toISOString(), resolucao: { motivo: "substituida por nova avaliacao", avaliacao_id: av.id } })
    .eq("paciente_id", pacienteId).in("status", ["aberta", "em_andamento"]).like("descricao", "Avaliação inicial:%");
  // Alerta de ideação aberto no meio do questionário vira parte desta tarefa (uma urgência por paciente na fila)
  if (r.rota === "urgencia") await s.from("tarefas").update({ status: "cancelada", concluida_em: new Date().toISOString(), resolucao: { motivo: "consolidada na avaliação inicial", avaliacao_id: av.id } })
    .eq("paciente_id", pacienteId).eq("tipo", "urgencia").in("status", ["aberta", "em_andamento"]).like("descricao", "PHQ-9 item 9%");
  await s.from("tarefas").insert({
    paciente_id: pacienteId, avaliacao_id: av.id, tipo: TIPO_TAREFA[r.rota], prioridade: r.prioridade, sla_ate: horasDepois(r.sla_horas),
    descricao: descricaoAvaliacao(r, { ...respostas, _fora_cobertura: (await s.from("pacientes").select("fora_cobertura").eq("id", pacienteId).maybeSingle()).data?.fora_cobertura === true }),
  });
  const flex = r.nos.N1 === "elegivel_flex_imc27_sem_comorbidade";
  await s.from("pacientes").update({
    etapa: r.rota === "consulta_sincrona" ? "consulta_agendada" : "aguardando_medico", sexo: respostas.sexo ?? null,
    faixa_flexibilizada: flex, exige_presencial_periodica: flex || r.cenarios[0] !== "sem_comorbidade_relevante",
  }).eq("id", pacienteId);

  // Nenhuma mensagem promete medicamento nem confirma elegibilidade: quem decide é o médico.
  const msg = r.rota === "consulta_sincrona"
    ? "Obrigado! Pelas suas respostas, o próximo passo é uma consulta por vídeo com um médico da equipe. Vamos te enviar opções de horário por aqui em até 24 horas."
    : r.rota === "urgencia"
    ? "Obrigado por responder. Uma pessoa da equipe vai falar com você agora. Se estiver em risco imediato, ligue 192 ou 188 (CVV)."
    : `Obrigado! Suas respostas foram enviadas para um médico da equipe, que vai revisar com atenção. Você recebe o retorno por aqui em até 48 horas.${respostas.exames_recentes === undefined ? " Se tiver exames de sangue dos últimos 6 meses, pode mandar foto ou PDF aqui." : ""}`;
  return { resultado: r, avaliacaoId: av.id as string, msg };
}

// Descrição da tarefa de revisão em linguagem de consultório (o prefixo "Avaliação inicial:" é usado para achar e substituir a tarefa)
const ROTA_TXT: Record<string, string> = { urgencia: "urgência", bloqueado: "bloqueado por contraindicação", nao_elegivel: "não elegível para medicação", consulta_sincrona: "consulta por vídeo", revisao_assincrona: "revisão médica sem vídeo" };
const DESVIO_TXT: Record<string, string> = { FLEX_IMC27_SEM_COMORB: "IMC 27 a 29,9 sem comorbidade (fora da bula)", FLEX_AVALIACAO_REMOTA: "avaliação 100% remota", FLEX_SINCRONA_NO_LUGAR_PRESENCIAL: "vídeo no lugar de presencial", FLEX_EXAMES_POSTERGADOS: "exames até o primeiro retorno", FLEX_SARCOPENIA_REMOTA: "sarcopenia avaliada por vídeo" };
// deno-lint-ignore no-explicit-any
const SAUDE_TXT: Record<string, string> = { muito_boa: "muito boa", boa: "boa", regular: "regular", ruim: "ruim", muito_ruim: "muito ruim" };
// deno-lint-ignore no-explicit-any
export function descricaoAvaliacao(r: any, respostas: Record<string, unknown> = {}): string {
  const imc = String(r.imc ?? "").replace(".", ",");
  // deno-lint-ignore no-explicit-any
  const alertas = (r.flags ?? []).map((f: any) => String(f.descricao ?? f.codigo).split(/[:.]/)[0].trim()).filter(Boolean);
  // deno-lint-ignore no-explicit-any
  const desvios = (r.desvios ?? []).map((d: any) => DESVIO_TXT[d.codigo] ?? d.codigo);
  const antes = (r.salvaguardas_bloqueantes ?? []).map((s: string) => (SALVAGUARDA_TEXTO as Record<string, string>)[s] ?? s);
  return `Avaliação inicial: ${ROTA_TXT[r.rota] ?? r.rota}, IMC ${imc}.` +
    (alertas.length ? ` Alertas: ${alertas.join("; ")}.` : "") +
    (desvios.length ? ` Flexibilizações: ${desvios.join("; ")}.` : "") +
    (antes.length ? ` Antes da receita: ${antes.join("; ")}.` : "") +
    (Number(respostas.cintura_cm) > 0 && Number(respostas.altura_cm) > 0 ? ` Cintura ${respostas.cintura_cm} cm (cintura/altura ${(Number(respostas.cintura_cm) / Number(respostas.altura_cm)).toFixed(2).replace(".", ",")}${Number(respostas.cintura_cm) / Number(respostas.altura_cm) >= 0.5 ? ", acima de 0,5" : ""}).` : "") +
    (SAUDE_TXT[respostas.saude_autoavaliacao as string] ? ` Saúde autoavaliada: ${SAUDE_TXT[respostas.saude_autoavaliacao as string]}.` : "") +
    (respostas._fora_cobertura ? " Fora da área de entrega: receita para farmácia local e aviso quando a entrega chegar." : "") +
    (relatoLivre(respostas.info_adicional) ? `\nRelato do paciente: "${relatoLivre(respostas.info_adicional)!.slice(0, 500)}"` : "");
}
