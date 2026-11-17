/**
 * Protótipo navegável da jornada (sem Meta, sem login): simula o site, o celular do paciente e o médico.
 * Protegido por token (header x-prototipo-token; segredo PROTOTIPO_TOKEN ou tabela clinica.prototipo_config). Só aceita números de teste (prefixo 55000),
 * que nunca são enviados à Meta.
 *
 * POST { acao, ... }
 *  site        { telefone, nome, respostas, consentimentos? } → mesmo caminho da função intake-site
 *  mensagem    { wa_id, texto? | id? | midia? {caminho, mime} }                          → mesmo núcleo do webhook; devolve o que o "WhatsApp" mostraria
 *  conversa    { wa_id }                                        → histórico com botões e listas
 *  fila        {}                                               → fila clínica + detalhes da avaliação
 *  decidir     { avaliacao_id, tarefa_id, decisao, concordancia, justificativa?, receita? } → como "Médico Protótipo"
 *  checkin     { wa_id }                                        → dispara o check-in semanal agora (como o agendador)
 *  paciente    { wa_id }                                        → ficha (etapa, medidas, planos, eventos, consentimentos)
 *  reset       { wa_id }                                        → apaga o paciente de teste
 */
import { db, json, cors } from "../_shared/db.ts";
import * as wa from "../_shared/whatsapp.ts";
import { processar } from "../_shared/conversa.ts";
import { receberSite } from "../_shared/intake.ts";
import { registrarDecisao } from "../_shared/decisao.ts";

let TOKEN = Deno.env.get("PROTOTIPO_TOKEN") ?? "";
async function tokenValido(recebido: string | null) {
  if (!TOKEN) { const { data } = await db().from("prototipo_config").select("token").eq("id", 1).maybeSingle(); TOKEN = data?.token ?? ""; }
  return !!TOKEN && recebido === TOKEN;
}
const teste = (w?: string) => typeof w === "string" && /^55000\d{6,9}$/.test(w);

async function medicoPrototipo() {
  const s = db();
  const { data } = await s.from("profissionais").select("*").eq("nome", "Médico Protótipo (simulação)").maybeSingle();
  if (data) return data;
  const { data: novo } = await s.from("profissionais").insert({ nome: "Médico Protótipo (simulação)", papel: "medico", conselho: "CRM", registro: "000000", uf: "SP" }).select().single();
  return novo;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...cors, "Access-Control-Allow-Headers": cors["Access-Control-Allow-Headers"] + ", x-prototipo-token" } });
  if (!(await tokenValido(req.headers.get("x-prototipo-token")))) return json({ erro: "token do protótipo inválido" }, 401);
  const b = await req.json().catch(() => ({}));
  const s = db();
  wa.caixaSaida.length = 0;

  try {
    switch (b.acao) {
      case "site": {
        const tel = String(b.telefone ?? "").replace(/\D/g, "");
        if (!teste(tel)) return json({ erro: "use um número de teste começando com 55000" }, 400);
        const { data: canal } = await s.from("canais").select("*").eq("codigo", b.canal ?? "bolt").eq("ativo", true).maybeSingle();
        if (!canal || canal.tipo !== "parceiro") return json({ erro: "canal parceiro desconhecido ou inativo" }, 400);
        const r = await receberSite({
          lead_id: `proto-${Date.now()}`, telefone: tel, nome: b.nome, email: b.email,
          consentimentos: b.consentimentos ?? { lgpd_dados_saude: true, comunicacao_whatsapp: true, telessaude: true, uso_ia: true, versao_termos: "prototipo", aceito_em: new Date().toISOString() },
          respostas: b.respostas ?? {},
        }, canal);
        return json({ ...r.body, whatsapp: wa.caixaSaida }, r.status);
      }
      case "mensagem": {
        if (!teste(b.wa_id)) return json({ erro: "número de teste inválido" }, 400);
        const m: Record<string, unknown> = { from: b.wa_id, id: `proto-${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)) };
        if (b.midia?.caminho) Object.assign(m, { type: b.midia.mime === "application/pdf" ? "document" : "image", _storage_path: b.midia.caminho, _mime: b.midia.mime, [b.midia.mime === "application/pdf" ? "document" : "image"]: { mime_type: b.midia.mime } });
        else if (b.id) Object.assign(m, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: b.id, title: b.titulo ?? b.id } } });
        else Object.assign(m, { type: "text", text: { body: String(b.texto ?? "") } });
        await processar(m, { profile: { name: b.nome ?? "Paciente teste" } });
        return json({ whatsapp: wa.caixaSaida });
      }
      case "conversa": {
        const { data: pac } = await s.from("pacientes").select("id").eq("wa_id", b.wa_id).maybeSingle();
        if (!pac) return json({ mensagens: [] });
        const { data: conv } = await s.from("conversas").select("id, estado, modo, contexto").eq("paciente_id", pac.id).single();
        const { data: msgs } = await s.from("mensagens").select("direcao, autor, conteudo, payload, created_at").eq("conversa_id", conv!.id).order("created_at").limit(300);
        return json({ conversa: conv, mensagens: msgs });
      }
      case "fila": {
        const { data } = await s.from("v_fila_clinica").select("*").limit(100);
        return json({ fila: data });
      }
      case "paciente": {
        const { data: pac } = await s.from("pacientes").select("*").eq(b.paciente_id ? "id" : "wa_id", b.paciente_id ?? b.wa_id).maybeSingle();
        if (!pac) return json({ paciente: null });
        const [av, med, pl, ev, cons, rx, seg] = await Promise.all([
          s.from("avaliacoes").select("*").eq("paciente_id", pac.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
          s.from("medidas").select("tipo, valor, medido_em").eq("paciente_id", pac.id).order("medido_em"),
          s.from("planos_cuidado").select("dominio, acoes, referencias").eq("paciente_id", pac.id),
          s.from("eventos_adversos").select("codigo, gravidade, notificar_vigimed, created_at").eq("paciente_id", pac.id),
          s.from("consentimentos").select("tipo, aceito, canal, created_at").eq("paciente_id", pac.id),
          s.from("receitas").select("farmaco, status, esquema, assinada_em").eq("paciente_id", pac.id),
          s.from("seguimentos").select("tipo, agendado_para, status").eq("paciente_id", pac.id).order("agendado_para"),
        ]);
        return json({ paciente: pac, avaliacao: av.data, medidas: med.data, planos: pl.data, eventos: ev.data, consentimentos: cons.data, receitas: rx.data, seguimentos: seg.data });
      }
      case "decidir": {
        const med = await medicoPrototipo();
        const r = await registrarDecisao(s, med, b);
        return json({ ...r, whatsapp: wa.caixaSaida }, (r as { status?: number }).status ?? 200);
      }
      case "checkin": {
        const { data: pac } = await s.from("pacientes").select("id, wa_id").eq("wa_id", b.wa_id).single();
        const { data: conv } = await s.from("conversas").select("id").eq("paciente_id", pac!.id).single();
        const texto = "Oi! Hora do seu check-in semanal (1 minuto). Vamos?";
        const r = await wa.botoes(pac!.wa_id, texto, [{ id: "m:checkin", titulo: "Fazer check-in" }, { id: "humano", titulo: "Falar com a equipe" }]);
        await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: texto, payload: r.body, tipo: "interactive" });
        await s.from("seguimentos").insert({ paciente_id: pac!.id, tipo: "checkin_semanal", agendado_para: new Date().toISOString(), status: "enviado", enviado_em: new Date().toISOString(), questionario_id: "seguimento_semanal" });
        return json({ whatsapp: wa.caixaSaida });
      }
      case "devolver": {
        const { data: pac } = await s.from("pacientes").select("id").eq(b.paciente_id ? "id" : "wa_id", b.paciente_id ?? b.wa_id).single();
        await s.from("conversas").update({ modo: "ia", estado: "acompanhamento", contexto: {} }).eq("paciente_id", pac!.id);
        await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString() }).eq("paciente_id", pac!.id).in("tipo", ["escalonamento_conversa", "urgencia"]).in("status", ["aberta", "em_andamento"]);
        return json({ ok: true });
      }
      case "reset": {
        if (!teste(b.wa_id)) return json({ erro: "só números de teste" }, 400);
        await s.from("pacientes").delete().eq("wa_id", b.wa_id);
        return json({ ok: true });
      }
      default:
        return json({ erro: "ação desconhecida" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ erro: String((e as Error)?.message ?? e) }, 500);
  }
});
