// Parecer de seguimento: junta os dados, roda o motor de seguimento e a IA, registra e permite a decisão médica assinada.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { avaliarSeguimento, CONDUTAS, DEGRAUS, NOME_FARMACO, type DadosSeguimento, type Farmaco } from "./seguimento.ts";
import { analisarSeguimento, MODELO_CLINICO, LLM_ATIVO } from "./llm.ts";
import { horasDepois } from "./db.ts";
import * as wa from "./whatsapp.ts";

const SEM = 7 * 86400000;
// deno-lint-ignore no-explicit-any
type S = SupabaseClient<any, any, any>;

export async function montarDados(s: S, pid: string) {
  const [{ data: k }, { data: doses }, { data: sint }, { data: msgs }] = await Promise.all([
    s.from("v_kanban").select("*").eq("id", pid).single(),
    s.from("doses").select("dose_mg, aplicada_em").eq("paciente_id", pid).gt("dose_mg", 0).order("aplicada_em", { ascending: false }).limit(60),
    s.from("eventos_adversos").select("codigo, intensidade, gravidade, created_at").eq("paciente_id", pid).gte("created_at", new Date(Date.now() - 14 * 86400000).toISOString()),
    s.from("mensagens").select("conteudo, created_at, conversas!inner(paciente_id)").eq("conversas.paciente_id", pid).eq("direcao", "entrada").order("created_at", { ascending: false }).limit(20),
  ]);
  const ds = doses ?? [], atual = ds[0] ? Number(ds[0].dose_mg) : null;
  let noDegrau = 0; for (const d of ds) { if (Number(d.dose_mg) === atual) noDegrau++; else break; }
  const f = (k?.farmaco ?? null) as Farmaco | null;
  const eficaz = f ? DEGRAUS[f].eficaz_min_mg : Infinity;
  const ultimaDose = ds[0] ? new Date(ds[0].aplicada_em).getTime() : null;
  const dados: DadosSeguimento = {
    farmaco: f, dose_atual_mg: atual, semanas_no_degrau: noDegrau, semanas_tratamento: k?.semanas_tratamento ?? 0,
    semanas_na_dose_eficaz: ds.filter((d) => Number(d.dose_mg) >= eficaz).length,
    doses_ultimas_4s: ds.filter((d) => Date.now() - new Date(d.aplicada_em).getTime() < 4 * SEM - 86400000).length,
    semanas_sem_aplicar: ultimaDose ? Math.floor((Date.now() - ultimaDose) / SEM) : 0,
    perda_total_pct: Number(k?.perda_pct ?? 0), ritmo_pct_semana: k?.ritmo_pct_semana != null ? Number(k.ritmo_pct_semana) : null,
    reganho_pct_nadir: Number(k?.reganho_pct ?? 0),
    sintomas_14d: (sint ?? []).map((e) => ({ codigo: e.codigo, intensidade: e.intensidade, gravidade: e.gravidade })),
    semanas_sintoma_gi_21d: Number(k?.semanas_sintoma_gi_21d ?? 0), humor: k?.humor != null ? Number(k.humor) : null,
    etapa: k?.etapa ?? "", imc_inicial: k?.imc != null ? Number(k.imc) : null, cenarios: k?.cenarios ?? [],
    receita_vence_em_dias: k?.receita_vence_em ? Math.floor((new Date(k.receita_vence_em).getTime() - Date.now()) / 86400000) : null,
  };
  return { dados, card: k, mensagens: (msgs ?? []).map((m) => m.conteudo as string).filter(Boolean).reverse() };
}

export async function gerarParecer(s: S, pid: string, opcoes: { ia?: boolean; tarefa_id?: string | null } = {}) {
  const { dados, card, mensagens } = await montarDados(s, pid);
  const motor = avaliarSeguimento(dados);
  const contexto = { ...dados, nome: undefined, peso_inicial: card?.peso_inicial, peso_atual: card?.peso_atual, fase: card?.fase, engajamento: card?.engajamento, dias_sem_resposta: card?.dias_sem_resposta };
  const ia = opcoes.ia === false ? null : await analisarSeguimento(contexto, motor as unknown as Record<string, unknown>, mensagens);
  const { data, error } = await s.from("pareceres").insert({
    paciente_id: pid, tarefa_id: opcoes.tarefa_id ?? null, versao_motor: motor.versao, entrada: dados, motor, ia,
    modelo: ia?.origem === "ia" ? MODELO_CLINICO : null, conduta_sugerida: motor.conduta, dose_sugerida_mg: motor.dose_sugerida_mg, prioridade: motor.prioridade,
  }).select().single();
  if (error) throw new Error(error.message);
  if (ia?.origem === "ia") await s.from("interacoes_ia").insert({ finalidade: "resumir_para_medico", modelo: MODELO_CLINICO, entrada: `parecer ${data.id}`, saida: ia, bandeiras: ia.concorda_com_motor ? [] : ["diverge_do_motor"] });
  return { ...data, ia_ativa: LLM_ATIVO };
}

export interface DecisaoSeguimento {
  parecer_id: string; conduta_final: string; dose_final_mg?: number | null; concordancia: "concorda" | "parcial" | "discorda";
  justificativa?: string | null; orientacoes?: string; mensagem_paciente?: string | null; proximo_retorno_dias?: number;
}

export async function decidirParecer(s: S, prof: { id: string; papel: string; nome: string }, b: DecisaoSeguimento) {
  if (!["medico", "diretor_tecnico"].includes(prof.papel)) return { erro: "a conduta é exclusiva do médico", status: 403 };
  const { data: p } = await s.from("pareceres").select("*").eq("id", b.parecer_id).single();
  if (!p) return { erro: "parecer não encontrado", status: 404 };
  if (p.decidido_em) return { erro: "este parecer já foi decidido", status: 409 };
  const divergente = b.conduta_final !== p.conduta_sugerida || (b.dose_final_mg ?? null) !== (p.dose_sugerida_mg ?? null);
  if ((b.concordancia !== "concorda" || divergente) && (!b.justificativa || b.justificativa.trim().length < 10))
    return { erro: "Conduta diferente da sugerida exige justificativa (mín. 10 caracteres) — Res. CFM 2.454/2026.", status: 400 };

  const agora = new Date().toISOString();
  const f = p.entrada?.farmaco as Farmaco | null;
  const doseTxt = b.dose_final_mg != null && f ? ` · ${NOME_FARMACO[f]} ${String(b.dose_final_mg).replace(".", ",")} ${DEGRAUS[f].unidade}` : "";
  const { data: at, error } = await s.from("atendimentos").insert({
    paciente_id: p.paciente_id, profissional_id: prof.id, tarefa_id: p.tarefa_id, modalidade: "assincrona", dominio: "medico",
    hipoteses: (p.motor?.achados ?? []).map((a: { texto: string }) => a.texto).join(" | ").slice(0, 2000),
    conduta: `${CONDUTAS[b.conduta_final as keyof typeof CONDUTAS] ?? b.conduta_final}${doseTxt}`, orientacoes: b.orientacoes ?? null,
    proximo_retorno: b.proximo_retorno_dias ? new Date(Date.now() + b.proximo_retorno_dias * 86400000).toISOString().slice(0, 10) : null,
    inicio: agora, fim: agora, assinado_em: agora,
  }).select().single();
  if (error) return { erro: error.message, status: 400 };

  await s.from("pareceres").update({ decidido_por: prof.id, decidido_em: agora, conduta_final: b.conduta_final, dose_final_mg: b.dose_final_mg ?? null, concordancia: b.concordancia, justificativa: b.justificativa ?? null, atendimento_id: at.id }).eq("id", p.id);
  await s.from("auditoria").insert({ acao: "PARECER_DECIDIDO", tabela: "pareceres", registro_id: p.id, dados: { sugerida: p.conduta_sugerida, final: b.conduta_final, dose_sugerida: p.dose_sugerida_mg, dose_final: b.dose_final_mg, concordancia: b.concordancia } });
  if (p.tarefa_id) await s.from("tarefas").update({ status: "concluida", concluida_em: agora, atribuida_a: prof.id, resolucao: { parecer_id: p.id, atendimento_id: at.id } }).eq("id", p.tarefa_id);

  // mudança de dose ou de molécula: receita nova em rascunho (assinatura ICP-Brasil na plataforma de prescrição) + tarefa
  const mudouDose = b.dose_final_mg != null && b.dose_final_mg !== p.entrada?.dose_atual_mg;
  if (mudouDose || b.conduta_final === "trocar_molecula") {
    const farm = b.conduta_final === "trocar_molecula" ? "tirzepatida" : f;
    if (farm) await s.from("receitas").insert({ paciente_id: p.paciente_id, atendimento_id: at.id, profissional_id: prof.id, farmaco: farm, esquema: { dose_mg: b.dose_final_mg, origem: "seguimento", parecer_id: p.id }, status: "rascunho" });
    await s.from("tarefas").insert({ paciente_id: p.paciente_id, tipo: "renovacao_receita", prioridade: "alta", sla_ate: horasDepois(24), descricao: `Assinar receita com a nova dose${doseTxt} (plataforma de prescrição com ICP-Brasil).` });
  }
  if (["suspender_e_avaliar", "pausar"].includes(b.conduta_final)) await s.from("pacientes").update({ etapa: "pausado" }).eq("id", p.paciente_id);
  if (b.conduta_final === "discutir_manutencao") await s.from("tarefas").insert({ paciente_id: p.paciente_id, tipo: "teleconsulta", prioridade: "normal", sla_ate: horasDepois(24 * 7), descricao: "Consulta para discutir a fase de manutenção." });

  if (b.mensagem_paciente?.trim()) {
    const { data: pac } = await s.from("pacientes").select("wa_id").eq("id", p.paciente_id).single();
    const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", p.paciente_id).single();
    const dentro = conv?.ultima_entrada_em && Date.now() - new Date(conv.ultima_entrada_em).getTime() < 23.5 * 3600 * 1000;
    const r = dentro ? await wa.texto(pac!.wa_id, b.mensagem_paciente) : await wa.template(pac!.wa_id, "atualizacao_plano", []);
    await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", wa_message_id: r.id, conteudo: dentro ? b.mensagem_paciente : "[template atualizacao_plano]", payload: r.body, tipo: dentro ? "text" : "template" });
  }
  return { ok: true, atendimento_id: at.id, receita_rascunho: mudouDose || b.conduta_final === "trocar_molecula" };
}
