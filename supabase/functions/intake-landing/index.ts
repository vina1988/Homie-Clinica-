/**
 * intake-landing — entrada pública da landing homiesaude.healthops.com.br
 *
 * Diferente da `intake-site` (servidor a servidor, assinada por parceiro), esta função é chamada pelo
 * navegador. Por isso: só aceita a origem da landing (CORS), exige Cloudflare Turnstile, limita envios
 * por IP e nunca confia no canal enviado sem conferir em `clinica.canais`.
 *
 * POST JSON
 *  { tipo: "avaliacao", paciente{nome,email,whatsapp,nascimento}, respostas{...}, consentimentos{lgpd_saude,telemedicina,whatsapp,termos},
 *    origem{primeiro,ultimo,ref_link,objetivo,cta}, turnstile_token, versao_consentimento, pagina }
 *  { tipo: "lead_calculadora", lead{nome,email,whatsapp,situacao,consentimentos{resumo,conteudo},entradas}, origem{...}, turnstile_token, ... }
 *  { tipo: "lead_ferramenta", lead{ferramenta,nome,email,whatsapp,consentimentos{resumo,conteudo},entradas,resultado}, origem{...}, turnstile_token, ... }
 * Respostas: 200 { ok: true, codigo? } · 4xx { ok: false, erro }
 *
 * Segredos (Edge Functions › Secrets): TURNSTILE_SECRET, ALLOWED_ORIGINS, INTAKE_HASH_SALT,
 * e opcionalmente INTAKE_PERMITIR_SEM_TURNSTILE=true (só para teste).
 * SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem no ambiente das funções.
 *
 * Adaptado do kit da landing à plataforma: usa o cliente compartilhado (_shared/db.ts) e chama
 * receberSite(corpo, canal) no formato "landing" (consentimentos, código HM, sem boas-vindas iniciadas pela clínica).
 */
import { db } from "../_shared/db.ts";
import { receberSite, type Canal } from "../_shared/intake.ts";

const clinica = () => db();

const ORIGENS = (Deno.env.get("ALLOWED_ORIGINS") ?? "https://homiesaude.healthops.com.br")
  .split(",").map((s) => s.trim()).filter(Boolean);

function cors(origin: string | null) {
  const ok = origin && ORIGENS.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin! : ORIGENS[0],
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
function resp(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...cors(origin) } });
}

async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function turnstileOk(token: string | null, ip: string) {
  const secret = Deno.env.get("TURNSTILE_SECRET");
  if (!secret) return Deno.env.get("INTAKE_PERMITIR_SEM_TURNSTILE") === "true";
  if (!token) return false;
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const j = await r.json().catch(() => ({}));
  return !!j.success;
}

const slug = (v: unknown, max = 60) => String(v ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9_-]/g, "_").slice(0, max) || null;
const txt = (v: unknown, max = 200) => (v == null ? null : String(v).slice(0, max));

async function resolverCanal(recebido: string | null) {
  if (!recebido) return { canal: "direto", canal_recebido: null };
  const { data } = await clinica().from("canais").select("codigo, ativo").eq("codigo", recebido).maybeSingle();
  if (data) return { canal: data.codigo, canal_recebido: null };
  return { canal: "direto", canal_recebido: recebido };
}

const FERRAMENTAS = ["imc", "gasto", "proteina", "passos", "hba1c", "caneta"];

// Só números e textos curtos, no máximo 12 campos: as ferramentas mandam medidas, não texto livre.
function limparEntradas(e: unknown): Record<string, number | string | boolean> {
  const out: Record<string, number | string | boolean> = {};
  if (!e || typeof e !== "object") return out;
  for (const [k, v] of Object.entries(e as Record<string, unknown>).slice(0, 12)) {
    const chave = String(k).replace(/[^a-z0-9_]/gi, "").slice(0, 20);
    if (!chave) continue;
    if (typeof v === "number" && isFinite(v)) out[chave] = Math.round(v * 100) / 100;
    else if (typeof v === "boolean") out[chave] = v;
    else if (typeof v === "string") out[chave] = v.slice(0, 40);
  }
  return out;
}

async function registrarOrigem(tipo: string, o: any, ipHash: string, extra: Record<string, unknown> = {}) {
  const ult = o?.ultimo ?? o?.primeiro ?? {};
  const { canal, canal_recebido } = await resolverCanal(slug(ult.canal, 30));
  const row = {
    tipo, canal, canal_recebido,
    campanha: slug(ult.campanha), parceiro: slug(ult.parceiro),
    ref_botao: txt(o?.ref_link, 40), cta: slug(o?.cta, 40), objetivo: slug(o?.objetivo, 40),
    utm: ult.utm ?? null, gclid: txt(ult.gclid, 200), fbclid: txt(ult.fbclid, 200),
    landing: txt(ult.landing), referrer: txt(ult.referrer),
    primeiro_toque: o?.primeiro ?? null, ultimo_toque: o?.ultimo ?? null,
    ip_hash: ipHash, ...extra,
  };
  const { data, error } = await clinica().from("origens").insert(row).select("id, codigo, canal, campanha").single();
  if (error) throw error;
  return data;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return resp({ ok: false, erro: "método" }, 405, origin);
  if (!origin || !ORIGENS.includes(origin)) return resp({ ok: false, erro: "origem não permitida" }, 403, origin);

  const corpo = await req.text();
  if (corpo.length > 20_000) return resp({ ok: false, erro: "payload grande" }, 413, origin);
  let b: any;
  try { b = JSON.parse(corpo); } catch { return resp({ ok: false, erro: "json" }, 400, origin); }

  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  const ipHash = await sha256((Deno.env.get("INTAKE_HASH_SALT") ?? "homie") + ip);

  const { data: dentroDoLimite } = await clinica().rpc("registrar_tentativa", { p_ip_hash: ipHash, p_limite: 6 });
  if (dentroDoLimite === false) return resp({ ok: false, erro: "muitas tentativas, aguarde alguns minutos" }, 429, origin);
  if (!(await turnstileOk(b.turnstile_token ?? null, ip))) return resp({ ok: false, erro: "verificação anti-robô falhou" }, 403, origin);

  try {
    // ---------------- Avaliação (vira paciente) ----------------
    if (b.tipo === "avaliacao") {
      const p = b.paciente ?? {};
      const c = b.consentimentos ?? {};
      const tel = String(p.whatsapp ?? "").replace(/\D/g, "");
      const nome = String(p.nome ?? "").trim().slice(0, 120);
      if (!nome || tel.length < 10 || tel.length > 13) return resp({ ok: false, erro: "nome e WhatsApp são obrigatórios" }, 422, origin);
      if (!c.lgpd_saude || !c.telemedicina || !c.termos) return resp({ ok: false, erro: "consentimentos obrigatórios ausentes" }, 422, origin);

      const { data: codigo } = await clinica().rpc("gerar_codigo_avaliacao");
      const origemRow = await registrarOrigem("avaliacao", b.origem, ipHash, { codigo });
      const telefone = tel.startsWith("55") ? tel : "55" + tel;

      const { data: canalRow } = await clinica().from("canais").select("codigo, nome, tipo, nome_exibicao, mostrar_nome").eq("codigo", origemRow.canal).single();
      const r = await receberSite({
        formato: "landing",
        origem_codigo: codigo,
        campanha: origemRow.campanha ?? null,
        enviar_boas_vindas: false,          // sem forma de pagamento na Meta: o paciente abre a conversa pelo botão
        telefone,
        nome,
        email: txt(p.email, 160),
        nascimento: txt(p.nascimento, 10),
        respostas: b.respostas ?? {},
        consentimentos: {
          lgpd_saude: true, telemedicina: true, termos: true, whatsapp_optin: !!c.whatsapp,
          versao: txt(b.versao_consentimento, 40), coletado_em: new Date().toISOString(), ip_hash: ipHash,
        },
      }, canalRow as Canal);
      if (r.status !== 200) return resp({ ok: false, erro: String(r.body.erro ?? "não foi possível registrar a avaliação") }, r.status, origin);

      const pacienteId = (r.body.paciente_id as string) ?? null;
      if (pacienteId) await clinica().from("origens").update({ paciente_id: pacienteId }).eq("id", origemRow.id);
      return resp({ ok: true, codigo }, 200, origin);
    }

    // ---------------- Contato da calculadora (não é paciente) ----------------
    if (b.tipo === "lead_calculadora") {
      const l = b.lead ?? {};
      const tel = String(l.whatsapp ?? "").replace(/\D/g, "");
      const email = String(l.email ?? "").trim().slice(0, 160);
      if (!l.consentimentos?.resumo) return resp({ ok: false, erro: "consentimento ausente" }, 422, origin);
      if (!email && tel.length < 10) return resp({ ok: false, erro: "contato ausente" }, 422, origin);
      const origemRow = await registrarOrigem("lead_calculadora", b.origem, ipHash);
      const e = l.entradas ?? {};
      const { error } = await clinica().from("leads_calculadora").insert({
        origem_id: origemRow.id,
        nome: txt(l.nome, 80), email: email || null, whatsapp: tel || null,
        situacao: ["em_tratamento", "pensando_parar", "ja_parei"].includes(l.situacao) ? l.situacao : null,
        consent_resumo: true, consent_conteudo: !!l.consentimentos?.conteudo,
        versao_consentimento: txt(b.versao_consentimento, 40),
        entradas: { meses: e.dur ?? null, idade: e.age ?? null, altura_cm: e.ht ?? null, peso_inicial: e.w0 ?? null, peso_atual: e.wn ?? null, sexo: e.sex ?? null },
      });
      if (error) throw error;
      // Envio do resumo por e-mail (Resend) fica para a próxima versão; registrar aqui quando existir.
      return resp({ ok: true }, 200, origin);
    }

    // ---------------- Contato das ferramentas educativas (não é paciente) ----------------
    if (b.tipo === "lead_ferramenta") {
      const l = b.lead ?? {};
      const ferramenta = String(l.ferramenta ?? "");
      if (!FERRAMENTAS.includes(ferramenta)) return resp({ ok: false, erro: "ferramenta desconhecida" }, 422, origin);
      const tel = String(l.whatsapp ?? "").replace(/\D/g, "");
      const email = String(l.email ?? "").trim().slice(0, 160);
      if (!l.consentimentos?.resumo) return resp({ ok: false, erro: "consentimento ausente" }, 422, origin);
      if (!email && tel.length < 10) return resp({ ok: false, erro: "contato ausente" }, 422, origin);
      const origemRow = await registrarOrigem("lead_ferramenta", b.origem, ipHash);
      const { error } = await clinica().from("leads_calculadora").insert({
        origem_id: origemRow.id, ferramenta,
        nome: txt(l.nome, 80), email: email || null, whatsapp: tel || null, situacao: null,
        consent_resumo: true, consent_conteudo: !!l.consentimentos?.conteudo,
        versao_consentimento: txt(b.versao_consentimento, 40),
        entradas: { valores: limparEntradas(l.entradas), resultado: txt(l.resultado, 300) },
      });
      if (error) throw error;
      return resp({ ok: true }, 200, origin);
    }

    return resp({ ok: false, erro: "tipo desconhecido" }, 400, origin);
  } catch (err) {
    console.error("intake-landing", err);
    return resp({ ok: false, erro: "falha interna" }, 500, origin);
  }
});
