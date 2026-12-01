/**
 * E-mail transacional (Resend). Sem RESEND_API_KEY, o envio é simulado e só fica registrado em clinica.emails_enviados.
 * LGPD (minimização): o e-mail nunca leva dado clínico. Só data, hora, profissional e o link da sala.
 */
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { MARCA } from "./marca.ts";

const KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const REMETENTE = Deno.env.get("EMAIL_REMETENTE") ?? `${MARCA.nome} Clínica Digital <consultas@healthops.com.br>`;
export const EMAIL_SIMULADO = !KEY;

export const emailValido = (e: unknown): e is string => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim()) && e.length <= 160;

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Modelo visual único: cabeçalho azul-marinho, texto, botão dourado, rodapé institucional. */
export function modeloEmail(p: { titulo: string; paragrafos: string[]; botao?: { rotulo: string; url: string }; rodape?: string }) {
  const corpo = p.paragrafos.map((x) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#1d2733">${esc(x)}</p>`).join("");
  const botao = p.botao ? `<p style="margin:22px 0"><a href="${esc(p.botao.url)}" style="background:#002e4f;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:10px;font-weight:600;font-size:15px;display:inline-block">${esc(p.botao.rotulo)}</a></p>
    <p style="margin:0 0 14px;font-size:12px;color:#6b7785">Se o botão não abrir, copie este endereço no navegador:<br><span style="word-break:break-all">${esc(p.botao.url)}</span></p>` : "";
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3f5f7;font-family:Arial,Helvetica,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f7;padding:24px 0"><tr><td align="center">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden">
    <tr><td style="background:#002e4f;padding:18px 24px;color:#ffffff;font-size:20px;font-weight:700">${esc(MARCA.nome)} <span style="color:#d7b626;font-size:12px;font-weight:600;letter-spacing:.12em;text-transform:uppercase">· Clínica Digital</span></td></tr>
    <tr><td style="padding:24px">
      <h1 style="margin:0 0 16px;font-size:19px;color:#002e4f">${esc(p.titulo)}</h1>${corpo}${botao}
    </td></tr>
    <tr><td style="padding:16px 24px;background:#f7f8fa;font-size:11px;line-height:1.5;color:#6b7785">${esc(p.rodape ?? `${MARCA.nome} Clínica Digital · ${MARCA.diretorTecnico}`)}<br>
      Este e-mail é automático. Para falar com a equipe, responda pelo WhatsApp da clínica.</td></tr>
  </table></td></tr></table></body></html>`;
  const texto = [p.titulo, "", ...p.paragrafos, ...(p.botao ? ["", `${p.botao.rotulo}: ${p.botao.url}`] : [])].join("\n");
  return { html, texto };
}

// deno-lint-ignore no-explicit-any
export async function enviarEmail(s: SupabaseClient<any, any, any>, e: { para: string; assunto: string; html: string; texto: string; paciente_id?: string; tipo: string; ref_id?: string }) {
  let status = "simulado", provedor_id: string | null = null, erro: string | null = null;
  if (!emailValido(e.para)) { status = "erro"; erro = "e-mail inválido"; }
  else if (KEY) {
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: REMETENTE, to: [e.para.trim()], subject: e.assunto, html: e.html, text: e.texto }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { status = "enviado"; provedor_id = j.id ?? null; } else { status = "erro"; erro = JSON.stringify(j).slice(0, 500); }
    } catch (x) { status = "erro"; erro = String(x).slice(0, 500); }
  }
  await s.from("emails_enviados").insert({ paciente_id: e.paciente_id ?? null, para: e.para, assunto: e.assunto, tipo: e.tipo, ref_id: e.ref_id ?? null, status, provedor_id, erro });
  return { status, erro };
}
