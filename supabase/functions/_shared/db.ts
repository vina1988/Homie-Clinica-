import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

/** Cliente com service role, restrito ao schema clinica. Uso exclusivo no servidor. */
// deno-lint-ignore no-explicit-any
export const db = (): SupabaseClient<any, "clinica", "clinica"> => createClient(SUPABASE_URL, SERVICE, { db: { schema: "clinica" }, auth: { persistSession: false } });

/** Identifica o profissional a partir do JWT do console. */
export async function profissionalDaRequisicao(req: Request) {
  const jwt = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!jwt) return null;
  const s = db();
  const { data: u } = await s.auth.getUser(jwt);
  if (!u?.user) return null;
  const { data } = await s.from("profissionais").select("*").eq("auth_user_id", u.user.id).eq("ativo", true).maybeSingle();
  return data as { id: string; nome: string; papel: string; conselho: string | null; registro: string; uf: string } | null;
}

export const horasDepois = (h: number) => new Date(Date.now() + h * 3600 * 1000).toISOString();

export const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("CONSOLE_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-prototipo-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

/**
 * Entrega um arquivo do prontuário direto pela função, já autenticada e auditada, sem gerar link assinado:
 * nada de URL que funcione fora do console (histórico do navegador, print, encaminhamento).
 */
export const binario = (dados: ArrayBuffer, mime: string) =>
  new Response(dados, { status: 200, headers: { ...cors, "Content-Type": mime || "application/octet-stream", "Content-Disposition": "inline", "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } });
