/**
 * Entrada pelo site boltsaude.com.br. O paciente preenche o questionário no site e chega à plataforma por aqui.
 *
 * POST (servidor do site → esta função), assinado com HMAC-SHA256 do corpo em `x-bolt-signature` (SITE_WEBHOOK_SECRET).
 * {
 *   "lead_id": "abc123", "telefone": "5511999999999", "nome": "...", "email": "...", "data_nascimento": "1984-05-02",
 *   "consentimentos": { "lgpd_dados_saude": true, "telessaude": true, "comunicacao_whatsapp": true, "uso_ia": true,
 *                       "versao_termos": "v1", "aceito_em": "2026-11-20T13:00:00Z", "ip": "..." },
 *   "respostas": { ...campos do questionário do site (ver mapa-site.ts) }
 * }
 * Sem consentimento LGPD e opt-in de WhatsApp, a função recusa: a Meta exige opt-in para a empresa iniciar a conversa.
 */
import { json } from "../_shared/db.ts";
import { receberSite } from "../_shared/intake.ts";

async function assinaturaOk(req: Request, corpo: string) {
  const secret = Deno.env.get("SITE_WEBHOOK_SECRET"); if (!secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(corpo)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  const rec = req.headers.get("x-bolt-signature") ?? "";
  if (rec.length !== hex.length) return false;
  let d = 0; for (let i = 0; i < hex.length; i++) d |= hex.charCodeAt(i) ^ rec.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método" }, 405);
  const corpo = await req.text();
  if (!(await assinaturaOk(req, corpo))) return json({ erro: "assinatura inválida" }, 401);
  const r = await receberSite(JSON.parse(corpo));
  return json(r.body, r.status);
});
