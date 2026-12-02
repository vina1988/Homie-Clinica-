/**
 * origem.ts — reconhece os códigos que chegam no WhatsApp e liga a conversa à origem certa (kit da landing, adaptado).
 *
 *  - Código de avaliação:  "Oi! Meu código de avaliação é HM-4F2K7."
 *  - Referência de botão:  "Olá! Quero falar com a equipe da Homie. (#LP-HERO.bolt.lancamento_dez26)"  → #<BOTAO>.<canal>[.<campanha>]
 */
import { db } from "./db.ts";

const RE_CODIGO = /\bHM-([A-HJ-NP-Z2-9]{5})\b/i;
const RE_REF = /#([A-Z0-9-]{2,30})\.([a-z0-9_]{2,30})(?:\.([a-z0-9_-]{2,60}))?/i;

export type Codigos = { codigoAvaliacao?: string; ref?: { botao: string; canal: string; campanha?: string } };

export function extrairCodigos(texto: string | null | undefined): Codigos {
  const t = String(texto ?? "");
  const out: Codigos = {};
  const c = t.match(RE_CODIGO);
  if (c) out.codigoAvaliacao = "HM-" + c[1].toUpperCase();
  const r = t.match(RE_REF);
  if (r) out.ref = { botao: r[1].toUpperCase(), canal: r[2].toLowerCase(), campanha: r[3]?.toLowerCase() };
  return out;
}

export type Vinculo =
  | { tipo: "avaliacao"; id: string; codigo: string; paciente_id: string | null; canal: string; campanha: string | null }
  | { tipo: "whatsapp_direto"; id?: string; canal?: string; campanha?: string | null };

/** Liga o número à origem. Só grava a primeira origem de cada número (não sobrescreve a atribuição). */
export async function vincularConversa(waId: string, texto: string, pacienteId?: string): Promise<Vinculo | null> {
  const cods = extrairCodigos(texto);
  if (!cods.codigoAvaliacao && !cods.ref) return null; // caminho comum: nenhuma consulta ao banco
  const s = db();

  if (cods.codigoAvaliacao) {
    const { data } = await s.from("origens").update({ wa_id: waId, vinculado_em: new Date().toISOString() })
      .eq("codigo", cods.codigoAvaliacao).select("id, codigo, paciente_id, canal, campanha").maybeSingle();
    if (data) return { tipo: "avaliacao", ...data };
  }

  if (cods.ref) {
    const { data: ja } = await s.from("origens").select("id").eq("wa_id", waId).limit(1);
    if (!ja?.length) {
      const { data: canal } = await s.from("canais").select("codigo").eq("codigo", cods.ref.canal).maybeSingle();
      const { data } = await s.from("origens").insert({
        tipo: "whatsapp_direto", canal: canal ? cods.ref.canal : "direto", canal_recebido: canal ? null : cods.ref.canal,
        campanha: cods.ref.campanha ?? null, ref_botao: cods.ref.botao, wa_id: waId, paciente_id: pacienteId ?? null, vinculado_em: new Date().toISOString(),
      }).select("id, canal, campanha").single();
      // Primeira entrada pelo botão: o paciente herda o canal (atribuição por encaminhador)
      if (canal && pacienteId) await s.from("pacientes").update({ canal: cods.ref.canal, encaminhado_em: new Date().toISOString() }).eq("id", pacienteId).is("encaminhado_em", null);
      return { tipo: "whatsapp_direto", ...(data ?? {}) };
    }
  }
  return null;
}

/** Texto que o webhook manda quando reconhece o código de uma avaliação enviada pela landing. */
export function mensagemAvaliacaoRecebida(primeiroNome: string | null, codigo: string, diretorTecnico: string) {
  const ola = primeiroNome ? `Olá, ${primeiroNome}!` : "Olá!";
  return `${ola} Recebemos sua avaliação (código ${codigo}). A equipe médica analisa e responde por esta conversa. ` +
    `Se faltar alguma informação, perguntamos nesta conversa. ${diretorTecnico}.\n\n` +
    `Usamos um assistente de IA para organizar as perguntas; as decisões clínicas são sempre de um médico. Se preferir seguir sem IA, toque no botão abaixo.`;
}

/** Remove os códigos de origem do texto antes de interpretá-lo (o paciente não "respondeu" nada com eles). */
export const semCodigos = (t: string) => t.replace(RE_REF, "").replace(/\(\s*\)/g, "").replace(/Meu código de avaliação é\s*HM-[A-Z0-9]{5}\.?/i, "").trim();
