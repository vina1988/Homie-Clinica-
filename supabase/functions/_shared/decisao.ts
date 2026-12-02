// Decisão médica (usada pelo console e pelo protótipo). Assina atendimento, atualiza etapa, cria planos e seguimentos, avisa o paciente.
import { faltantes } from "./receita.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { horasDepois } from "./db.ts";
import * as wa from "./whatsapp.ts";

export const MSG_DECISAO: Record<string, string> = {
  iniciar_tratamento: "O médico revisou sua avaliação e montou seu plano de tratamento. Você vai receber a receita digital e as orientações por aqui. Toda semana vamos fazer um check-in rápido. Digite *menu* para ver seu plano.",
  nao_elegivel: "O médico revisou sua avaliação. Neste momento, o tratamento com medicação não é indicado para o seu caso, pelos critérios das diretrizes médicas. Podemos te ajudar com acompanhamento nutricional e de atividade física. Digite *menu* para ver as opções.",
  bloqueado: "O médico revisou sua avaliação. Por segurança, o tratamento com essa medicação não é recomendado na sua situação atual. A equipe pode conversar com você por aqui.",
  consulta_sincrona: "O médico revisou suas respostas e gostaria de conversar com você por vídeo antes de definir o tratamento. Vamos enviar opções de horário.",
  encaminhar: "O médico revisou sua avaliação e recomenda uma avaliação presencial com especialista antes de iniciar. Vamos te enviar a orientação por aqui.",
};

export interface Decisao {
  avaliacao_id: string; tarefa_id?: string; decisao: string; concordancia: "concorda" | "parcial" | "discorda"; justificativa?: string | null;
  atendimento?: { modalidade?: string; anamnese?: string; hipoteses?: string; cid10?: string[] | null; conduta?: string; orientacoes?: string; proximo_retorno?: string };
  receita?: { farmaco: string; esquema: Record<string, unknown>; apresentacao?: string };
}

// deno-lint-ignore no-explicit-any
export async function registrarDecisao(s: SupabaseClient<any, any, any>, prof: { id: string; nome: string; papel: string }, b: Decisao) {
  if (!["medico", "diretor_tecnico"].includes(prof.papel)) return { erro: "decisão clínica é exclusiva do médico", status: 403 };
  const { data: av } = await s.from("avaliacoes").select("*").eq("id", b.avaliacao_id).single();
  if (!av) return { erro: "avaliação não encontrada", status: 404 };
  if (b.concordancia === "discorda" && !b.justificativa) return { erro: "justifique a divergência com o motor (auditoria CFM 2.454/2026)", status: 400 };
  if (b.decisao === "iniciar_tratamento" && ["bloqueado", "nao_elegivel"].includes(av.rota) && !b.justificativa)
    return { erro: "iniciar tratamento com rota bloqueado/não elegível exige justificativa clínica registrada", status: 400 };

  const agora = new Date().toISOString();
  const { data: at, error } = await s.from("atendimentos").insert({
    paciente_id: av.paciente_id, profissional_id: prof.id, tarefa_id: b.tarefa_id ?? null, modalidade: b.atendimento?.modalidade ?? "assincrona",
    anamnese: b.atendimento?.anamnese, hipoteses: b.atendimento?.hipoteses, cid10: b.atendimento?.cid10, conduta: b.atendimento?.conduta ?? b.decisao,
    orientacoes: b.atendimento?.orientacoes, proximo_retorno: b.atendimento?.proximo_retorno, inicio: agora, fim: agora, assinado_em: agora,
  }).select().single();
  if (error) return { erro: error.message, status: 400 };

  await s.from("avaliacoes").update({ revisada_por: prof.id, revisada_em: agora, decisao_medica: b.concordancia, justificativa_divergencia: b.justificativa ?? null }).eq("id", av.id);
  if (b.tarefa_id) await s.from("tarefas").update({ status: "concluida", concluida_em: agora, atribuida_a: prof.id, resolucao: { decisao: b.decisao, atendimento_id: at.id } }).eq("id", b.tarefa_id);

  const etapa = ({ iniciar_tratamento: "em_tratamento", nao_elegivel: "nao_elegivel", bloqueado: "bloqueado", consulta_sincrona: "consulta_agendada", encaminhar: "pausado" } as Record<string, string>)[b.decisao];
  await s.from("pacientes").update({ etapa, medico_responsavel: prof.id, ...(b.decisao === "iniciar_tratamento" ? { data_inicio_tratamento: agora.slice(0, 10) } : {}) }).eq("id", av.paciente_id);

  let receitaId: string | null = null;
  if (b.decisao === "iniciar_tratamento") {
    const planos = (av.plano_multidisciplinar ?? []) as { dominio: string; acao: string; referencias: string[] }[];
    for (const d of ["nutricional", "fisico", "mental"]) {
      const ps = planos.filter((p) => p.dominio === d);
      await s.from("planos_cuidado").insert({ paciente_id: av.paciente_id, dominio: d, acoes: ps.map((p) => p.acao), referencias: ps.flatMap((p) => p.referencias), revisar_em: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10) });
    }
    const semana = 7 * 86400000;
    await s.from("seguimentos").insert([
      { paciente_id: av.paciente_id, tipo: "checkin_semanal", agendado_para: new Date(Date.now() + semana).toISOString(), questionario_id: "seguimento_semanal" },
      { paciente_id: av.paciente_id, tipo: "retorno_medico", agendado_para: new Date(Date.now() + 4 * semana).toISOString() },
      { paciente_id: av.paciente_id, tipo: "nutricao", agendado_para: new Date(Date.now() + 3 * 86400000).toISOString() },
      { paciente_id: av.paciente_id, tipo: "renovacao_receita", agendado_para: new Date(Date.now() + 80 * 86400000).toISOString() },
    ]);
    await s.from("tarefas").insert({ paciente_id: av.paciente_id, tipo: "nutricao", dominio: "nutricional", prioridade: "normal", sla_ate: horasDepois(72), descricao: "Primeira orientação nutricional estruturada (OMS C3; ABESO R1–R2)" });
    if (b.receita) {
      const { data: rx, error: erx } = await s.from("receitas").insert({ paciente_id: av.paciente_id, atendimento_id: at.id, profissional_id: prof.id, farmaco: b.receita.farmaco, esquema: b.receita.esquema, apresentacao: b.receita.apresentacao, status: "rascunho" }).select().single();
      if (erx) return { erro: `receita: ${erx.message}`, status: 400 };
      receitaId = rx.id;
      // a receita é emitida e assinada (ICP-Brasil) na plataforma integrada ao SNCR; aqui fica a tarefa e o pacote pronto
      await s.from("tarefas").insert({ paciente_id: av.paciente_id, tipo: "renovacao_receita", dominio: "medico", prioridade: "alta", sla_ate: horasDepois(24), descricao: "Emitir a receita na plataforma (Memed): pacote de prescrição pronto na ficha, aba Prescrição." });
    }
  }
  if (b.decisao === "consulta_sincrona") await s.from("tarefas").insert({ paciente_id: av.paciente_id, avaliacao_id: av.id, tipo: "teleconsulta", prioridade: "alta", sla_ate: horasDepois(24), descricao: "Médico pediu consulta por vídeo" });

  // Aviso ao paciente
  const { data: pac } = await s.from("pacientes").select("wa_id").eq("id", av.paciente_id).single();
  const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", av.paciente_id).single();
  const texto = MSG_DECISAO[b.decisao] ?? "O médico revisou sua avaliação.";
  const { data: dp } = await s.from("pacientes").select("*").eq("id", av.paciente_id).single();
  const pedeDados = !!receitaId && faltantes(dp ?? {}).length > 0;
  const convite = b.decisao === "iniciar_tratamento" ? "\n\nQuando puder, complete o seu perfil (4 min): ajuda a equipe a montar o plano do seu jeito." : "";
  const corpo = `${texto}${pedeDados ? "\n\nPara emitir sua receita, preciso de alguns dados: CPF, data de nascimento e endereço. Leva 1 minuto." : ""}${convite}\n\n— ${prof.nome}`;
  const r = wa.dentroJanela24h(conv?.ultima_entrada_em) ? await wa.botoes(pac!.wa_id, corpo, b.decisao === "iniciar_tratamento" ? (pedeDados ? [{ id: "dados:iniciar", titulo: "Enviar meus dados" }, { id: "m:complemento", titulo: "Completar meu perfil" }, { id: "menu", titulo: "Menu" }] : [{ id: "m:complemento", titulo: "Completar meu perfil" }, { id: "menu", titulo: "Menu" }]) : pedeDados ? [{ id: "dados:iniciar", titulo: "Enviar meus dados" }, { id: "menu", titulo: "Menu" }] : [{ id: "menu", titulo: "Menu" }]) : await wa.template(pac!.wa_id, "resultado_avaliacao");
  await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto, payload: r.body ?? null, tipo: String(r.body?.type ?? "text") });
  await s.from("conversas").update({ estado: "acompanhamento", contexto: {} }).eq("id", conv!.id);
  return { ok: true, atendimento_id: at.id, receita_id: receitaId };
}
