/**
 * Entrada de pacientes encaminhados por parceiros (o primeiro é a Bolt Med, canal "bolt").
 * O paciente preenche o questionário no site do parceiro, e o servidor do parceiro envia para cá.
 *
 * POST /intake-site?canal=<codigo>   (o canal precisa estar ativo em clinica.canais)
 * Assinatura: HMAC-SHA256 do corpo bruto, em hexadecimal, no cabeçalho `x-homie-signature`.
 * Segredo: variável de ambiente indicada em clinica.canais.segredo_env (ex.: WEBHOOK_SECRET_BOLT). Um segredo por parceiro.
 * {
 *   "lead_id": "abc123", "telefone": "5511999999999", "nome": "...", "email": "...", "data_nascimento": "1984-05-02",
 *   "consentimentos": { "lgpd_dados_saude": true, "telessaude": true, "comunicacao_whatsapp": true, "uso_ia": true,
 *                       "versao_termos": "v1", "aceito_em": "2026-11-20T13:00:00Z", "ip": "..." },
 *   "respostas": { ...campos do questionário do parceiro (ver mapa-site.ts) }
 * }
 * Sem consentimento LGPD e opt-in de WhatsApp, a função recusa: a Meta exige opt-in para a empresa iniciar a conversa.
 * Os consentimentos precisam nomear a clínica como responsável pelo tratamento dos dados de saúde (não o parceiro).
 */
import { db, json } from "../_shared/db.ts";
import { receberSite } from "../_shared/intake.ts";

async function assinaturaOk(req: Request, corpo: string, secret: string | undefined) {
  if (!secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(corpo)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  const rec = req.headers.get("x-homie-signature") ?? "";
  if (rec.length !== hex.length) return false;
  let d = 0; for (let i = 0; i < hex.length; i++) d |= hex.charCodeAt(i) ^ rec.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método" }, 405);
  const codigo = new URL(req.url).searchParams.get("canal") ?? "";
  const { data: canal } = await db().from("canais").select("*").eq("codigo", codigo).eq("ativo", true).eq("tipo", "parceiro").maybeSingle();
  if (!canal) return json({ erro: "canal desconhecido ou inativo" }, 404);
  const corpo = await req.text();
  if (!(await assinaturaOk(req, corpo, canal.segredo_env ? Deno.env.get(canal.segredo_env) : undefined))) return json({ erro: "assinatura inválida" }, 401);
  const r = await receberSite(JSON.parse(corpo), canal);
  return json(r.body, r.status);
});
