/**
 * API do console clínico (autenticada por JWT de profissional).
 *  POST /painel-api/responder  { paciente_id, texto }                 → envia mensagem como profissional
 *  POST /painel-api/assumir    { paciente_id, modo: 'humano'|'ia' }   → assume/devolve a conversa
 *  POST /painel-api/decidir    { avaliacao_id, tarefa_id, decisao, concordancia, justificativa, atendimento }
 *        decisao: 'iniciar_tratamento' | 'nao_elegivel' | 'bloqueado' | 'consulta_sincrona' | 'encaminhar'
 *  POST /painel-api/presencial { paciente_id, data?, indicar? }       → indica (médico) ou registra consulta presencial
 */
import { db, json, cors, profissionalDaRequisicao, horasDepois } from "../_shared/db.ts";
import * as wa from "../_shared/whatsapp.ts";

const MSG: Record<string, string> = {
  iniciar_tratamento: "O médico revisou sua avaliação e montou seu plano de tratamento. Você vai receber a receita digital e as orientações por aqui. Toda semana vamos fazer um check-in rápido para acompanhar sua evolução.",
  nao_elegivel: "O médico revisou sua avaliação. Neste momento, o tratamento com medicação não é indicado para o seu caso, pelos critérios das diretrizes médicas. Podemos te ajudar com acompanhamento nutricional e de atividade física. Quer saber mais?",
  bloqueado: "O médico revisou sua avaliação. Por segurança, o tratamento com essa medicação não é recomendado na sua situação atual. Ele deixou orientações, e a equipe pode conversar com você por aqui.",
  consulta_sincrona: "O médico revisou suas respostas e gostaria de conversar com você por vídeo antes de definir o tratamento. Vamos enviar opções de horário.",
  encaminhar: "O médico revisou sua avaliação e recomenda uma avaliação presencial com especialista antes de iniciar. Vamos te enviar a orientação por aqui.",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const prof = await profissionalDaRequisicao(req);
  if (!prof) return json({ erro: "não autorizado" }, 401);
  const rota = new URL(req.url).pathname.split("/").pop();
  const b = await req.json();
  const s = db();

  const enviarAoPaciente = async (pacienteId: string, texto: string, templateFora = "mensagem_equipe") => {
    const { data: pac } = await s.from("pacientes").select("wa_id").eq("id", pacienteId).single();
    const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", pacienteId).single();
    const dentro = wa.dentroJanela24h(conv?.ultima_entrada_em);
    const r = dentro ? await wa.texto(pac!.wa_id, texto) : await wa.template(pac!.wa_id, templateFora, [prof.nome]);
    await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto });
    return { enviado: !r.erro, via: dentro ? "texto" : "template", erro: r.erro };
  };

  if (rota === "responder") return json(await enviarAoPaciente(b.paciente_id, `${b.texto}\n\n— ${prof.nome}`));

  if (rota === "assumir") {
    await s.from("conversas").update({ modo: b.modo, profissional_atribuido: b.modo === "humano" ? prof.id : null, estado: b.modo === "ia" ? "acompanhamento" : undefined }).eq("paciente_id", b.paciente_id);
    if (b.modo === "ia") await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString(), resolucao: { por: prof.id } }).eq("paciente_id", b.paciente_id).eq("tipo", "escalonamento_conversa").in("status", ["aberta", "em_andamento"]);
    return json({ ok: true });
  }

  if (rota === "decidir") {
    if (!["medico", "diretor_tecnico"].includes(prof.papel)) return json({ erro: "decisão clínica é exclusiva do médico" }, 403);
    const { data: av } = await s.from("avaliacoes").select("*").eq("id", b.avaliacao_id).single();
    if (!av) return json({ erro: "avaliação não encontrada" }, 404);
    if (b.concordancia === "discorda" && !b.justificativa) return json({ erro: "justifique a divergência com o motor (auditoria CFM 2.454/2026)" }, 400);
    if (b.decisao === "iniciar_tratamento" && ["bloqueado", "nao_elegivel"].includes(av.rota) && !b.justificativa)
      return json({ erro: "iniciar tratamento com rota bloqueado/não elegível exige justificativa clínica registrada" }, 400);

    // Prontuário: atendimento assíncrono assinado
    const { data: at, error } = await s.from("atendimentos").insert({
      paciente_id: av.paciente_id, profissional_id: prof.id, tarefa_id: b.tarefa_id, modalidade: b.atendimento?.modalidade ?? "assincrona",
      anamnese: b.atendimento?.anamnese, hipoteses: b.atendimento?.hipoteses, cid10: b.atendimento?.cid10, conduta: b.atendimento?.conduta ?? b.decisao,
      orientacoes: b.atendimento?.orientacoes, proximo_retorno: b.atendimento?.proximo_retorno, inicio: new Date().toISOString(), fim: new Date().toISOString(),
      assinado_em: new Date().toISOString(),
    }).select().single();
    if (error) return json({ erro: error.message }, 400);

    await s.from("avaliacoes").update({ revisada_por: prof.id, revisada_em: new Date().toISOString(), decisao_medica: b.concordancia, justificativa_divergencia: b.justificativa }).eq("id", av.id);
    if (b.tarefa_id) await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString(), atribuida_a: prof.id, resolucao: { decisao: b.decisao, atendimento_id: at.id } }).eq("id", b.tarefa_id);

    const etapa = { iniciar_tratamento: "em_tratamento", nao_elegivel: "nao_elegivel", bloqueado: "bloqueado", consulta_sincrona: "consulta_agendada", encaminhar: "pausado" }[b.decisao as string];
    await s.from("pacientes").update({ etapa, medico_responsavel: prof.id, ...(b.decisao === "iniciar_tratamento" ? { data_inicio_tratamento: new Date().toISOString().slice(0, 10) } : {}) }).eq("id", av.paciente_id);

    if (b.decisao === "iniciar_tratamento") {
      // OMS C3: plano multidisciplinar obrigatório; OMS C2: monitoramento
      const planos = (av.plano_multidisciplinar ?? []) as { dominio: string; acao: string; referencias: string[] }[];
      for (const d of ["nutricional", "fisico", "mental"]) {
        const acoes = planos.filter((p) => p.dominio === d).map((p) => p.acao);
        await s.from("planos_cuidado").insert({ paciente_id: av.paciente_id, dominio: d, acoes, referencias: planos.filter((p) => p.dominio === d).flatMap((p) => p.referencias), revisar_em: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10) });
      }
      const semana = 7 * 86400000;
      await s.from("seguimentos").insert([
        { paciente_id: av.paciente_id, tipo: "checkin_semanal", agendado_para: new Date(Date.now() + semana).toISOString(), questionario_id: "seguimento_semanal" },
        { paciente_id: av.paciente_id, tipo: "retorno_medico", agendado_para: new Date(Date.now() + 4 * semana).toISOString() },     // ABESO: mensal nos 3 primeiros meses
        { paciente_id: av.paciente_id, tipo: "nutricao", agendado_para: new Date(Date.now() + 3 * 86400000).toISOString() },
        { paciente_id: av.paciente_id, tipo: "renovacao_receita", agendado_para: new Date(Date.now() + 80 * 86400000).toISOString() }, // receita de 90 dias
      ]);
      await s.from("tarefas").insert({ paciente_id: av.paciente_id, tipo: "nutricao", dominio: "nutricional", prioridade: "normal", sla_ate: horasDepois(72), descricao: "Primeira orientação nutricional estruturada (OMS C3; ABESO R1–R2)" });
    }
    const envio = await enviarAoPaciente(av.paciente_id, MSG[b.decisao] ?? "O médico revisou sua avaliação.", "resultado_avaliacao");
    if (b.decisao === "consulta_sincrona") await s.from("tarefas").insert({ paciente_id: av.paciente_id, avaliacao_id: av.id, tipo: "teleconsulta", prioridade: "alta", sla_ate: horasDepois(24), descricao: "Médico pediu consulta por vídeo" });
    return json({ ok: true, atendimento_id: at.id, envio });
  }

  if (rota === "presencial") {
    if (b.indicar) { await s.from("pacientes").update({ presencial_indicada: true }).eq("id", b.paciente_id); return json({ ok: true }); }
    await s.from("pacientes").update({ ultima_presencial_em: b.data, presencial_indicada: false }).eq("id", b.paciente_id);
    await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString() }).eq("paciente_id", b.paciente_id).eq("tipo", "presencial").in("status", ["aberta", "em_andamento"]);
    return json({ ok: true });
  }
  return json({ erro: "rota desconhecida" }, 404);
});
