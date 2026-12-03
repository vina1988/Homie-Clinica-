// WhatsApp Cloud API (Meta). Docs: https://developers.facebook.com/docs/whatsapp/cloud-api
import type { Item } from "./questionarios.ts";

const VERSAO = Deno.env.get("WA_GRAPH_VERSION") ?? "v21.0";
const PHONE_ID = Deno.env.get("WA_PHONE_NUMBER_ID") ?? "";
const TOKEN = Deno.env.get("WA_ACCESS_TOKEN") ?? "";
export const MODO_SIMULACAO = !TOKEN || Deno.env.get("WA_SIMULACAO") === "true";

/** Caixa de saída do modo simulação: o protótipo lê daqui o que "o WhatsApp" teria mostrado. */
export const caixaSaida: Record<string, unknown>[] = [];

export type Envio = { id?: string; erro?: string; body?: Record<string, unknown> };

async function enviar(body: Record<string, unknown>): Promise<Envio> {
  // Números de teste (prefixo 55000) nunca saem para a Meta, mesmo com token configurado.
  if (MODO_SIMULACAO || String(body.to ?? "").startsWith("55000")) {
    caixaSaida.push(body);
    return { id: `sim-${crypto.randomUUID()}`, body };
  }
  const r = await fetch(`https://graph.facebook.com/${VERSAO}/${PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...body }),
  });
  const j = await r.json();
  if (!r.ok) { console.error("WA erro", j); return { erro: JSON.stringify(j.error ?? j), body }; }
  return { id: j.messages?.[0]?.id, body };
}

const corta = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Envia um PDF como documento: sobe a mídia na Meta (sem link público) e manda pelo id. */
export async function documento(to: string, bytes: Uint8Array, nomeArquivo: string, legenda: string): Promise<Envio> {
  const body = { to, type: "document", document: { filename: nomeArquivo, caption: corta(legenda, 1024) } };
  if (MODO_SIMULACAO || to.startsWith("55000")) { caixaSaida.push(body); return { id: `sim-${crypto.randomUUID()}`, body }; }
  const fd = new FormData();
  fd.append("messaging_product", "whatsapp"); fd.append("type", "application/pdf");
  fd.append("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), nomeArquivo);
  const up = await fetch(`https://graph.facebook.com/${VERSAO}/${PHONE_ID}/media`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` }, body: fd });
  const ju = await up.json();
  if (!up.ok || !ju.id) { console.error("WA mídia", ju); return { erro: JSON.stringify(ju.error ?? ju), body }; }
  return enviar({ to, type: "document", document: { id: ju.id, filename: nomeArquivo, caption: corta(legenda, 1024) } });
}
export const texto = (to: string, body: string) => enviar({ to, type: "text", text: { body: corta(body, 4096), preview_url: true } });

export function botoes(to: string, body: string, opcoes: { id: string; titulo: string }[]) {
  return enviar({ to, type: "interactive", interactive: { type: "button", body: { text: corta(body, 1024) },
    action: { buttons: opcoes.slice(0, 3).map((o) => ({ type: "reply", reply: { id: o.id, title: corta(o.titulo, 20) } })) } } });
}

export function lista(to: string, body: string, rotulo: string, opcoes: { id: string; titulo: string; descricao?: string }[]) {
  return enviar({ to, type: "interactive", interactive: { type: "list", body: { text: corta(body, 1024) },
    action: { button: corta(rotulo, 20), sections: [{ title: "Opções", rows: opcoes.slice(0, 10).map((o) => ({ id: o.id, title: corta(o.titulo, 24), description: o.descricao ? corta(o.descricao, 72) : undefined })) }] } } });
}

/** Mensagem com botão que abre um link (interactive cta_url). */
export function ctaUrl(to: string, body: string, rotulo: string, url: string) {
  return enviar({ to, type: "interactive", interactive: { type: "cta_url", body: { text: corta(body, 1024) },
    action: { name: "cta_url", parameters: { display_text: corta(rotulo, 20), url } } } });
}

/** Templates aprovados pela Meta são obrigatórios fora da janela de 24 h. */
export function template(to: string, nome: string, parametros: string[] = [], idioma = "pt_BR") {
  return enviar({ to, type: "template", template: { name: nome, language: { code: idioma },
    components: parametros.length ? [{ type: "body", parameters: parametros.map((t) => ({ type: "text", text: t })) }] : [] } });
}

/** Renderiza um item de questionário no formato mais adequado ao WhatsApp. */
export function perguntar(to: string, item: Item, progresso: string) {
  const rod = progresso ? `\n\n_${progresso}_` : "";
  const corpo = `${item.intro ? item.intro + "\n\n" : ""}${item.texto}${rod}`;
  const ops = item.opcoes ?? [];
  if (item.imagem && (item.tipo === "numero" || item.tipo === "texto")) return enviar({ to, type: "image", image: { link: item.imagem, caption: corta(corpo, 1024) } });
  if ((item.tipo === "sim_nao" || item.tipo === "escolha") && ops.length <= 3 && ops.every((o) => o.titulo.length <= 20)) {
    return botoes(to, corpo, ops.map((o) => ({ id: `q:${item.id}:${o.id}`, titulo: o.titulo })));
  }
  if (item.tipo === "escolha" && ops.length <= 10) {
    return lista(to, corpo, "Escolher", ops.map((o) => ({ id: `q:${item.id}:${o.id}`, titulo: o.titulo.slice(0, 24), descricao: (o as { descricao?: string }).descricao ?? (o.titulo.length > 24 ? o.titulo : undefined) })));
  }
  if (item.tipo === "multipla") {
    return texto(to, `${item.intro ? item.intro + "\n\n" : ""}${item.texto}\n\n0. ${item.nenhuma ?? "Nenhuma destas"}\n${ops.map((o) => `${o.id}. ${o.titulo}`).join("\n")}${rod}`);
  }
  return texto(to, corpo);
}

/** Valida X-Hub-Signature-256 com o App Secret. */
export async function assinaturaValida(req: Request, corpoBruto: string): Promise<boolean> {
  const secret = Deno.env.get("WA_APP_SECRET");
  if (!secret) return MODO_SIMULACAO; // em produção o secret é obrigatório
  const assinatura = req.headers.get("x-hub-signature-256")?.replace("sha256=", "") ?? "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(corpoBruto));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== assinatura.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ assinatura.charCodeAt(i);
  return diff === 0;
}

/** Marca a mensagem como lida (✓✓ azul) e mostra "digitando..." até a resposta sair (Cloud API, até 25 s). */
/** ✓✓ azul. "digitando..." só quando o sistema vai mesmo responder agora (nunca no modo humano, para não prometer resposta). */
export async function marcarLida(messageId: string, digitando = true) {
  if (MODO_SIMULACAO || !messageId) return;
  const body: Record<string, unknown> = { messaging_product: "whatsapp", status: "read", message_id: messageId };
  if (digitando) body.typing_indicator = { type: "text" };
  await fetch(`https://graph.facebook.com/${VERSAO}/${PHONE_ID}/messages`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(body) });
}

export const dentroJanela24h = (ultimaEntrada?: string | null) =>
  !!ultimaEntrada && Date.now() - new Date(ultimaEntrada).getTime() < 23.5 * 3600 * 1000;
