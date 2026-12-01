/**
 * Régua de contatos automáticos (touchpoints). Funções puras: o agendador reúne os dados e grava os envios.
 * Ordem de decisão para cada contato devido: descadastro → horário → limite de frequência → janela de 24 h.
 * Essenciais (clínica e segurança) furam o descadastro e o limite, nunca o horário.
 */
export type Prioridade = "clinica" | "operacional" | "educativa";
export interface Regra { id: string; gatilho: string; parametros: Record<string, unknown>; prioridade: Prioridade; essencial: boolean; validade_horas: number; ordem: number }
export interface Config { max_dia: number; max_semana: number; hora_inicio: number; hora_fim: number; fuso: string; templates_ativos: boolean }
export interface Devido { regra: Regra; paciente_id: string; chave: string }

const PESO: Record<Prioridade, number> = { clinica: 0, operacional: 1, educativa: 2 };
export const ordenar = (l: Devido[]) => [...l].sort((a, b) => PESO[a.regra.prioridade] - PESO[b.regra.prioridade] || a.regra.ordem - b.regra.ordem);

export function horaLocal(agora: Date, fuso: string) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: fuso, hour: "2-digit", hour12: false }).format(agora)) % 24;
}
export function dataLocal(agora: Date, fuso: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" }).format(agora); // AAAA-MM-DD
}
export function diaSemanaLocal(agora: Date, fuso: string) {
  const d = new Intl.DateTimeFormat("pt-BR", { timeZone: fuso, weekday: "long" }).format(agora).replace("-feira", "");
  return d.charAt(0).toUpperCase() + d.slice(1); // "Segunda", "Sábado"…
}
export function semanaISO(agora: Date) {
  const d = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate()));
  const dia = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - dia);
  const ini = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return `${d.getUTCFullYear()}-S${String(Math.ceil(((+d - +ini) / 86400000 + 1) / 7)).padStart(2, "0")}`;
}

export type Decisao = { acao: "enviar" } | { acao: "esperar"; status: "aguardando_janela" | "pendente"; motivo: string } | { acao: "descartar"; status: "limite" | "descadastrado"; motivo: string };

/** O que fazer com um contato devido para um paciente, agora. */
export function decidir(r: Regra, ctx: { agora: Date; cfg: Config; optout: boolean; enviadosHoje: number; enviadosSemana: number; janelaAberta: boolean }): Decisao {
  if (ctx.optout && !r.essencial) return { acao: "descartar", status: "descadastrado", motivo: "paciente pediu para não receber contatos não essenciais" };
  const h = horaLocal(ctx.agora, ctx.cfg.fuso);
  if (h < ctx.cfg.hora_inicio || h >= ctx.cfg.hora_fim) return { acao: "esperar", status: "pendente", motivo: `fora do horário (${ctx.cfg.hora_inicio}h–${ctx.cfg.hora_fim}h)` };
  if (!r.essencial && (ctx.enviadosHoje >= ctx.cfg.max_dia || ctx.enviadosSemana >= ctx.cfg.max_semana)) {
    return r.prioridade === "educativa" ? { acao: "descartar", status: "limite", motivo: "limite de frequência" } : { acao: "esperar", status: "pendente", motivo: "limite de frequência (tenta de novo amanhã)" };
  }
  if (!ctx.janelaAberta && !ctx.cfg.templates_ativos) return { acao: "esperar", status: "aguardando_janela", motivo: "fora da janela de 24 h e sem modelos ativos: sai quando o paciente escrever" };
  return { acao: "enviar" };
}

/** Gatilhos por tempo de tratamento: dispara no dia D (tolerância de 2 dias para não perder por atraso do agendador). */
export function diaDeTratamento(inicio: string | null | undefined, agora: Date) {
  if (!inicio) return null;
  return Math.floor((+agora - +new Date(inicio)) / 86400000);
}
export const noDia = (d: number | null, alvo: number, tolerancia = 2) => d !== null && d >= alvo && d <= alvo + tolerancia;

/** Platô: 3+ pesos nas últimas N semanas, variação entre o maior e o menor abaixo de X% do primeiro. */
export function plato(pesos: { valor: number; medido_em: string }[], agora: Date, semanas = 4, variacaoPct = 0.5) {
  const desde = +agora - semanas * 7 * 86400000;
  const v = pesos.filter((p) => +new Date(p.medido_em) >= desde).map((p) => Number(p.valor));
  if (v.length < 3) return false;
  return ((Math.max(...v) - Math.min(...v)) / v[0]) * 100 < variacaoPct;
}
