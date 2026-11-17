/**
 * Parecer de seguimento (apoio à decisão, Res. CFM 2.454/2026).
 * POST { acao, ... } — protótipo: header x-prototipo-token; produção: JWT do profissional (profissionalDaRequisicao).
 *  gerar   { paciente_id, ia?: true, tarefa_id? } → roda motor + IA, grava e devolve o parecer
 *  ultimo  { paciente_id }                         → último parecer (e se já foi decidido)
 *  decidir { parecer_id, conduta_final, dose_final_mg?, concordancia, justificativa?, orientacoes?, mensagem_paciente?, proximo_retorno_dias? }
 */
import { db, json, cors, profissionalDaRequisicao } from "../_shared/db.ts";
import { gerarParecer, decidirParecer } from "../_shared/parecer.ts";
import { CONDUTAS, DEGRAUS } from "../_shared/seguimento.ts";
import * as wa from "../_shared/whatsapp.ts";

let TOKEN = Deno.env.get("PROTOTIPO_TOKEN") ?? "";
async function autorizado(req: Request) {
  const prof = await profissionalDaRequisicao(req).catch(() => null);
  if (prof) return prof;
  const s = db();
  if (!TOKEN) TOKEN = (await s.from("prototipo_config").select("token").eq("id", 1).maybeSingle()).data?.token ?? "";
  if (!TOKEN || req.headers.get("x-prototipo-token") !== TOKEN) return null;
  const { data } = await s.from("profissionais").select("*").eq("nome", "Médico Protótipo (simulação)").maybeSingle();
  return data;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const prof = await autorizado(req);
  if (!prof) return json({ erro: "não autorizado" }, 401);
  const b = await req.json().catch(() => ({}));
  const s = db();
  wa.caixaSaida.length = 0;
  try {
    if (b.acao === "gerar") return json({ parecer: await gerarParecer(s, b.paciente_id, { ia: b.ia !== false, tarefa_id: b.tarefa_id ?? null }), condutas: CONDUTAS, degraus: DEGRAUS });
    if (b.acao === "ultimo") {
      const { data } = await s.from("pareceres").select("*").eq("paciente_id", b.paciente_id).order("created_at", { ascending: false }).limit(1).maybeSingle();
      return json({ parecer: data, condutas: CONDUTAS, degraus: DEGRAUS });
    }
    if (b.acao === "decidir") {
      const r = await decidirParecer(s, prof, b);
      return json({ ...r, whatsapp: wa.caixaSaida }, (r as { status?: number }).status ?? 200);
    }
    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    console.error(e);
    return json({ erro: String((e as Error)?.message ?? e) }, 500);
  }
});
