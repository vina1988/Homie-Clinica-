/**
 * Agendador (chamado por pg_cron a cada 15 min). Envia check-ins, lembretes e reengajamento;
 * marca não respostas; garante a consulta presencial ≤ 180 dias (CFM 2.314/2022).
 * Protegido por CRON_SECRET (header x-cron-secret).
 */
import { db, json, horasDepois } from "../_shared/db.ts";
import * as wa from "../_shared/whatsapp.ts";

const TEMPLATES: Record<string, { nome: string; texto: string }> = {
  checkin_semanal: { nome: "checkin_semanal", texto: "Oi! Hora do seu check-in semanal (1 minuto). Vamos?" },
  presencial_180d: { nome: "lembrete_presencial", texto: "Seu acompanhamento inclui uma consulta presencial a cada 6 meses. Vamos agendar a sua?" },
  renovacao_receita: { nome: "renovacao_receita", texto: "Sua receita vence em breve. Para renovar, o médico precisa revisar seu acompanhamento. Podemos fazer agora?" },
  reengajamento: { nome: "reengajamento", texto: "Sentimos sua falta no check-in. Está tudo bem com o tratamento? Responda aqui, mesmo que seja só um \"oi\"." },
  conteudo_educativo: { nome: "conteudo_educativo", texto: "Dica da equipe: proteína em todas as refeições e treino de força ajudam a manter a massa muscular durante a perda de peso." },
};

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== Deno.env.get("CRON_SECRET")) return json({ erro: "não autorizado" }, 401);
  const s = db();
  const agora = new Date().toISOString();
  const relatorio = { enviados: 0, sem_resposta: 0, presenciais: 0, sla: 0 };

  // 1) Envios devidos
  const { data: devidos } = await s.from("seguimentos").select("*, pacientes(wa_id, etapa)").eq("status", "agendado").lte("agendado_para", agora).limit(200);
  for (const seg of devidos ?? []) {
    const pac = seg.pacientes; if (!pac || ["encerrado", "pausado"].includes(pac.etapa)) { await s.from("seguimentos").update({ status: "cancelado" }).eq("id", seg.id); continue; }
    const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em, modo").eq("paciente_id", seg.paciente_id).single();
    const t = TEMPLATES[seg.tipo] ?? TEMPLATES.conteudo_educativo;
    const r = wa.dentroJanela24h(conv?.ultima_entrada_em)
      ? (seg.tipo === "checkin_semanal" ? await wa.botoes(pac.wa_id, t.texto, [{ id: "checkin", titulo: "Fazer check-in" }, { id: "humano", titulo: "Falar com a equipe" }]) : await wa.texto(pac.wa_id, t.texto))
      : await wa.template(pac.wa_id, seg.template_wa ?? t.nome);
    await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: t.texto });
    await s.from("seguimentos").update({ status: r.erro ? "agendado" : "enviado", enviado_em: agora, tentativas: seg.tentativas + 1 }).eq("id", seg.id);
    if (!r.erro) relatorio.enviados++;
    // Próximo check-in semanal
    if (seg.tipo === "checkin_semanal" && !r.erro) {
      await s.from("seguimentos").insert({ paciente_id: seg.paciente_id, tipo: "checkin_semanal", agendado_para: new Date(new Date(seg.agendado_para).getTime() + 7 * 86400000).toISOString(), questionario_id: "seguimento_semanal" });
    }
  }

  // 2) Sem resposta em 48 h → reengajamento; 2 seguidos → tarefa para a equipe (retenção)
  const limite = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const { data: pendentes } = await s.from("seguimentos").select("id, paciente_id").eq("status", "enviado").eq("tipo", "checkin_semanal").lte("enviado_em", limite);
  for (const p of pendentes ?? []) {
    await s.from("seguimentos").update({ status: "sem_resposta" }).eq("id", p.id);
    relatorio.sem_resposta++;
    const { count } = await s.from("seguimentos").select("id", { count: "exact", head: true }).eq("paciente_id", p.paciente_id).eq("status", "sem_resposta").gte("enviado_em", new Date(Date.now() - 21 * 86400000).toISOString());
    if ((count ?? 0) >= 2) {
      await s.from("tarefas").insert({ paciente_id: p.paciente_id, tipo: "retorno", prioridade: "normal", sla_ate: horasDepois(24), descricao: "Retenção: 2 check-ins sem resposta em 3 semanas. Contato ativo (risco de abandono; ABESO cita 54% em 1 ano)." });
    } else {
      await s.from("seguimentos").insert({ paciente_id: p.paciente_id, tipo: "reengajamento", agendado_para: agora });
    }
  }

  // 3) Presencial ≤ 180 dias: abre tarefa aos 150 dias
  const { data: venc } = await s.from("pacientes").select("id, ultima_presencial_em, data_inicio_tratamento").in("etapa", ["em_tratamento", "manutencao"]);
  for (const p of venc ?? []) {
    const ref = p.ultima_presencial_em ?? p.data_inicio_tratamento; if (!ref) continue;
    const dias = (Date.now() - new Date(ref).getTime()) / 86400000;
    if (dias >= 150) {
      const { data: aberta } = await s.from("tarefas").select("id").eq("paciente_id", p.id).eq("tipo", "presencial_180d").in("status", ["aberta", "em_andamento"]).maybeSingle();
      if (!aberta) {
        await s.from("tarefas").insert({ paciente_id: p.id, tipo: "presencial_180d", prioridade: dias >= 180 ? "alta" : "normal", sla_ate: horasDepois(72), descricao: `Consulta presencial: ${Math.round(dias)} dias desde a última (limite 180; CFM 2.314/2022).` });
        await s.from("seguimentos").insert({ paciente_id: p.id, tipo: "presencial_180d", agendado_para: agora });
        relatorio.presenciais++;
      }
    }
  }

  // 4) SLA estourado em urgência → reabre como urgente e registra (alerta externo a configurar: Slack/e-mail)
  const { data: estouradas } = await s.from("tarefas").select("id, tipo").in("status", ["aberta"]).lt("sla_ate", agora).eq("prioridade", "urgente");
  relatorio.sla = estouradas?.length ?? 0;
  if (relatorio.sla) console.warn("SLA urgente estourado", estouradas);

  return json(relatorio);
});
