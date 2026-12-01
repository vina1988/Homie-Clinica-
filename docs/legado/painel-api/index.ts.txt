/**
 * API do console clínico (autenticada por JWT de profissional).
 *  POST /painel-api/responder  { paciente_id, texto }                 → envia mensagem como profissional
 *  POST /painel-api/assumir    { paciente_id, modo: 'humano'|'ia' }   → assume/devolve a conversa
 *  POST /painel-api/decidir    { avaliacao_id, tarefa_id, decisao, concordancia, justificativa, atendimento }
 *        decisao: 'iniciar_tratamento' | 'nao_elegivel' | 'bloqueado' | 'consulta_sincrona' | 'encaminhar'
 *  POST /painel-api/presencial { paciente_id, data?, indicar? }       → indica (médico) ou registra consulta presencial
 */
import { db, json, cors, profissionalDaRequisicao } from "../_shared/db.ts";
import * as wa from "../_shared/whatsapp.ts";
import { registrarDecisao } from "../_shared/decisao.ts";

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
    const r = await registrarDecisao(s, prof, b);
    return json(r, (r as { status?: number }).status ?? 200);
  }

  if (rota === "presencial") {
    if (b.indicar) { await s.from("pacientes").update({ presencial_indicada: true }).eq("id", b.paciente_id); return json({ ok: true }); }
    await s.from("pacientes").update({ ultima_presencial_em: b.data, presencial_indicada: false }).eq("id", b.paciente_id);
    await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString() }).eq("paciente_id", b.paciente_id).eq("tipo", "presencial").in("status", ["aberta", "em_andamento"]);
    return json({ ok: true });
  }
  return json({ erro: "rota desconhecida" }, 404);
});
