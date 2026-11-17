// Base de respostas prontas (FAQ + modelos). O robô usa só FAQs APROVADAS pela direção técnica e sem pendências.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export interface Resposta { id: string; tipo: "faq" | "modelo"; categoria: string; titulo: string; pergunta: string; palavras_chave: string[]; texto: string; canal: "bot" | "equipe"; clinico: boolean; status: string; escopo?: string }

export const normalizar = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

let cache: { em: number; lista: Resposta[] } | null = null;
// deno-lint-ignore no-explicit-any
export async function faqsAprovadas(s: SupabaseClient<any, any, any>): Promise<Resposta[]> {
  if (cache && Date.now() - cache.em < 60_000) return cache.lista;
  const { data } = await s.from("respostas_prontas").select("*").eq("tipo", "faq").eq("status", "aprovado");
  cache = { em: Date.now(), lista: (data ?? []).filter((r: Resposta) => !r.texto.includes("[A DEFINIR")) };
  return cache.lista;
}

/**
 * Só as respostas que valem para o canal do paciente: as clínicas (todos) e as do próprio canal.
 * Paciente de parceiro não recebe a política comercial da clínica, e paciente direto não recebe texto de parceiro.
 */
export const paraCanal = (l: Resposta[], canal: string) => l.filter((r) => (r.escopo ?? "clinica") === "clinica" || r.escopo === canal);

/** Casamento por palavras-chave (determinístico). Devolve a melhor FAQ se a pontuação for clara. */
export function buscarFAQ(texto: string, lista: Resposta[]): Resposta | null {
  const t = " " + normalizar(texto) + " ";
  const pont = lista.map((r) => ({ r, p: r.palavras_chave.reduce((acc, k) => { const n = normalizar(k); return n && t.includes(" " + n) ? acc + n.length : acc; }, 0) }))
    .filter((x) => x.p > 0).sort((a, b) => b.p - a.p);
  if (!pont.length) return null;
  if (pont[1] && pont[1].p === pont[0].p && pont[1].r.categoria !== pont[0].r.categoria) return null; // empate entre assuntos diferentes: deixa para a IA/equipe
  return pont[0].r;
}

export function preencher(texto: string, vars: Record<string, string | number | null | undefined>) {
  return texto.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null && vars[k] !== "" ? String(vars[k]) : m));
}

/** Resumo das FAQs aprovadas para o classificador (IA) usar como única fonte. */
export const faqParaIA = (l: Resposta[]) => l.filter((r) => r.canal === "bot" && !r.clinico).map((r) => `- [${r.id}] ${r.pergunta}: ${r.texto.replace(/\n/g, " ")}`).join("\n");
