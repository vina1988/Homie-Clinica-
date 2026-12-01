/**
 * Trava de validação das saídas de IA (modelo híbrido, Etapa 1; Res. CFM 2.454/2026).
 * Toda mensagem que a IA redige para o paciente passa por aqui. A política por categoria
 * (clinica.ia_politica) decide se sai direto, se fica pendente até um humano validar, ou se
 * nem é redigida (vai direto para a equipe). Tudo fica registrado em clinica.ia_saidas.
 */
// deno-lint-ignore-file no-explicit-any
type Db = any;

/** Versões dos agentes: mudar o texto de instrução (prompt) de um agente = subir a versão aqui. */
export const VERSOES_AGENTE: Record<string, string> = {
  atendimento: "atendimento-2026.12.01",
  biblioteca: "biblioteca-faq",
};

export type ModoIA = "direto" | "validacao" | "humano";
export type Politica = { categoria: string; modo: ModoIA; nunca_libera: boolean; prazo_horas: number };

/** Decisão pura (testável): o que fazer com uma saída, dada a política e se a conversa recusou IA. */
export function decidirModo(pol: Politica | null, semIA: boolean): ModoIA {
  if (semIA) return "humano";
  if (!pol) return "validacao"; // categoria desconhecida nunca sai direto
  if (pol.nunca_libera && pol.modo === "direto") return "validacao";
  return pol.modo;
}

/** Prazo de validação: soma as horas da política (mínimo 15 min). */
export function prazoDe(pol: Politica | null, agora = new Date()): Date {
  const h = Math.max(pol?.prazo_horas ?? 4, 0.25);
  return new Date(agora.getTime() + h * 3600_000);
}

export async function politica(s: Db, categoria: string): Promise<Politica | null> {
  const { data } = await s.from("ia_politica").select("categoria, modo, nunca_libera, prazo_horas").eq("categoria", categoria).maybeSingle();
  return data ? { ...data, prazo_horas: Number(data.prazo_horas) } : null;
}

export type Proposta = {
  paciente_id: string; conversa_id?: string | null; agente: string; categoria: string;
  entrada?: string; proposta: string; modelo?: string | null; semIA?: boolean;
  /** Versão do agente quando ela vem do banco (clinica.agentes); senão usa VERSOES_AGENTE. */
  versao_agente?: string;
};

/**
 * Registra a saída e devolve o que o chamador deve fazer:
 *  - "direto": enviar já (o registro fica como "direta");
 *  - "validacao": NÃO enviar; avisar o paciente que a resposta está em revisão;
 *  - "humano": NÃO enviar nem guardar proposta; passar para a equipe.
 */
export async function proporSaida(s: Db, p: Proposta): Promise<{ modo: ModoIA; id?: string; prazo?: Date }> {
  const pol = await politica(s, p.categoria);
  const modo = decidirModo(pol, !!p.semIA);
  if (modo === "humano") return { modo };
  const base = {
    paciente_id: p.paciente_id, conversa_id: p.conversa_id ?? null, agente: p.agente,
    versao_agente: p.versao_agente ?? VERSOES_AGENTE[p.agente] ?? `${p.agente}-sem-versao`, categoria: p.categoria,
    modelo: p.modelo ?? null, entrada: p.entrada?.slice(0, 2000) ?? null, proposta: p.proposta,
  };
  if (modo === "direto") {
    const { data } = await s.from("ia_saidas").insert({ ...base, status: "direta", final: p.proposta, enviado_em: new Date().toISOString() }).select("id").single();
    return { modo, id: data?.id };
  }
  const prazo = prazoDe(pol);
  const { data } = await s.from("ia_saidas").insert({ ...base, status: "pendente", prazo_ate: prazo.toISOString() }).select("id").single();
  return { modo, id: data?.id, prazo };
}

/** Texto ao paciente enquanto a resposta aguarda revisão humana. */
export function avisoEmRevisao(prazo?: Date): string {
  const h = prazo ? Math.max(1, Math.round((prazo.getTime() - Date.now()) / 3600_000)) : 4;
  return `Recebi sua mensagem. Por segurança, as respostas do nosso assistente de IA passam pela revisão da equipe antes de chegar a você. Respondo por aqui em até ${h} hora${h > 1 ? "s" : ""} (atendimento das 8h às 20h). Se for urgente, responda "equipe".`;
}
