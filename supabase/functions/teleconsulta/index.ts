/**
 * Cria a sala de teleconsulta, registra o atendimento e envia o link ao paciente pelo WhatsApp.
 * O console do médico abre a mesma sala embutida (iframe), dentro da ferramenta.
 *
 * Provedor:
 *  - "daily" (recomendado para produção; exige DAILY_API_KEY e contrato com cláusulas de proteção de dados);
 *  - "jitsi" (apenas desenvolvimento: meet.jit.si público não tem contrato de tratamento de dados).
 */
import { db, json, cors, profissionalDaRequisicao } from "../_shared/db.ts";
import * as wa from "../_shared/whatsapp.ts";
import { MARCA } from "../_shared/marca.ts";

const PROVEDOR = Deno.env.get("VIDEO_PROVEDOR") ?? "jitsi";

async function criarSala(minutosValidade: number, inicio: Date) {
  if (PROVEDOR === "daily") {
    const exp = Math.floor(inicio.getTime() / 1000) + minutosValidade * 60;
    const r = await fetch("https://api.daily.co/v1/rooms", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("DAILY_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ privacy: "private", properties: { exp, enable_chat: true, enable_recording: false, max_participants: 4, lang: "pt" } }),
    });
    const sala = await r.json();
    if (!r.ok) throw new Error(`Daily: ${JSON.stringify(sala)}`);
    const tok = async (owner: boolean) => {
      const t = await fetch("https://api.daily.co/v1/meeting-tokens", {
        method: "POST", headers: { Authorization: `Bearer ${Deno.env.get("DAILY_API_KEY")}`, "Content-Type": "application/json" },
        body: JSON.stringify({ properties: { room_name: sala.name, is_owner: owner, exp } }),
      });
      return (await t.json()).token as string;
    };
    return { url: sala.url as string, url_paciente: `${sala.url}?t=${await tok(false)}`, url_medico: `${sala.url}?t=${await tok(true)}` };
  }
  const nome = `${MARCA.prefixoSala}-${crypto.randomUUID()}`;
  const url = `https://meet.jit.si/${nome}`;
  return { url, url_paciente: url, url_medico: url };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const prof = await profissionalDaRequisicao(req);
  if (!prof) return json({ erro: "não autorizado" }, 401);
  const { paciente_id, tarefa_id, agendado_para, duracao_min = 30, dominio = "medico" } = await req.json();
  const s = db();
  const { data: pac } = await s.from("pacientes").select("id, wa_id, nome").eq("id", paciente_id).single();
  if (!pac) return json({ erro: "paciente não encontrado" }, 404);

  const quando = agendado_para ? new Date(agendado_para) : new Date();
  const sala = await criarSala(duracao_min + 60, quando);
  const { data: at, error } = await s.from("atendimentos").insert({
    paciente_id, profissional_id: prof.id, tarefa_id, modalidade: "video", dominio, agendado_para: quando.toISOString(),
    sala_url: sala.url_medico, sala_provedor: PROVEDOR,
  }).select().single();
  if (error) return json({ erro: error.message }, 400);
  if (tarefa_id) await s.from("tarefas").update({ status: "em_andamento", atribuida_a: prof.id }).eq("id", tarefa_id);
  await s.from("pacientes").update({ etapa: "consulta_agendada" }).eq("id", paciente_id);

  const quandoTxt = quando.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", paciente_id).single();
  const msg = `Sua consulta por vídeo com ${prof.nome} (${prof.registro ? `${prof.conselho ?? "CRM"} ${prof.registro}-${prof.uf}` : `equipe ${MARCA.nome}`}) está marcada para ${quandoTxt}.\n\nNo horário, toque no link (não precisa instalar nada): ${sala.url_paciente}\n\nTenha à mão uma balança e, se possível, fita métrica.`;
  const r = wa.dentroJanela24h(conv?.ultima_entrada_em)
    ? await wa.texto(pac.wa_id, msg)
    : await wa.template(pac.wa_id, "teleconsulta_agendada", [prof.nome, quandoTxt, sala.url_paciente]);
  await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: msg });
  return json({ atendimento: at, sala_medico: sala.url_medico });
});
