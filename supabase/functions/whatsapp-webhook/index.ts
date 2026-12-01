/**
 * Webhook do WhatsApp Cloud API. Valida a assinatura e entrega cada mensagem ao núcleo da conversa.
 */
import { db } from "../_shared/db.ts";
import * as wa from "../_shared/whatsapp.ts";
import { processar, avisarFalha } from "../_shared/conversa.ts";

const VERIFY = Deno.env.get("WA_VERIFY_TOKEN") ?? "";

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === "GET") {
    if (url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === VERIFY && VERIFY)
      return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
    return new Response("forbidden", { status: 403 });
  }
  const bruto = await req.text();
  if (!(await wa.assinaturaValida(req, bruto))) return new Response("assinatura inválida", { status: 401 });
  const body = JSON.parse(bruto);
  const tarefas: Promise<unknown>[] = [];
  for (const entry of body.entry ?? []) for (const ch of entry.changes ?? []) {
    const v = ch.value ?? {};
    for (const st of v.statuses ?? []) tarefas.push(Promise.resolve(db().from("mensagens").update({ status_entrega: st.status }).eq("wa_message_id", st.id)));
    for (const m of v.messages ?? []) tarefas.push(processar(m, v.contacts?.[0]).catch(async (e) => { console.error("erro processar", e); await avisarFalha(m, e); }));
  }
  await Promise.all(tarefas);
  return new Response("ok", { status: 200 }); // a Meta reenvia se não receber 200 rápido
});
