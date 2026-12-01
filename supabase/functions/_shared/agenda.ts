/**
 * Agenda de teleconsultas: funções puras (sem banco). A função `agenda` e o WhatsApp reúnem os dados e chamam estas regras.
 * Fuso: horário de Brasília (UTC−3 fixo; sem horário de verão desde 2019).
 * Regra inicial (DT, 01/12/2026): o paciente só marca a partir do 1º dia útil seguinte; consultas de 10 a 20 min.
 */
export const OFFSET = "-03:00";
const MS_DIA = 86400000;

export interface Disponibilidade { profissional_id: string; dia_semana: number; inicio: string; fim: string; duracao_min: number; ativo?: boolean }
export interface Intervalo { profissional_id: string; inicio: string | Date; fim: string | Date }
export interface Slot { profissional_id: string; inicio: Date; fim: Date; duracao_min: number }
export interface CfgAgenda { antecedencia_dias_uteis: number; janela_dias: number; max_opcoes: number }

/** Data local AAAA-MM-DD em Brasília. */
export function dataBR(d: Date) { return new Date(d.getTime() - 3 * 3600000).toISOString().slice(0, 10); }
/** Dia da semana local (0 = domingo). */
export function diaSemanaBR(dataISO: string) { return new Date(`${dataISO}T12:00:00${OFFSET}`).getUTCDay(); }
export function somaDias(dataISO: string, n: number) { return dataBR(new Date(new Date(`${dataISO}T12:00:00${OFFSET}`).getTime() + n * MS_DIA)); }
export const instante = (dataISO: string, hhmm: string) => new Date(`${dataISO}T${hhmm.slice(0, 5)}:00${OFFSET}`);

export function eDiaUtil(dataISO: string, feriados: Set<string>) {
  const d = diaSemanaBR(dataISO);
  return d !== 0 && d !== 6 && !feriados.has(dataISO);
}

/** Primeiro dia em que o paciente pode marcar: o N-ésimo dia útil depois de hoje. */
export function primeiroDiaPermitido(agora: Date, n: number, feriados: Set<string>) {
  let d = dataBR(agora), contados = 0;
  if (n <= 0) return d;
  while (contados < n) { d = somaDias(d, 1); if (eDiaUtil(d, feriados)) contados++; }
  return d;
}

const sobrepoe = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1;

/** Todos os horários livres entre o primeiro dia permitido e a janela. */
export function gerarSlots(p: { disp: Disponibilidade[]; bloqueios: Intervalo[]; ocupados: Intervalo[]; feriados: Set<string>; agora: Date; cfg: CfgAgenda; aPartirDe?: string }): Slot[] {
  const inicioDia = p.aPartirDe && p.aPartirDe > primeiroDiaPermitido(p.agora, p.cfg.antecedencia_dias_uteis, p.feriados)
    ? p.aPartirDe : primeiroDiaPermitido(p.agora, p.cfg.antecedencia_dias_uteis, p.feriados);
  const limite = somaDias(dataBR(p.agora), p.cfg.janela_dias);
  const ocup = [...p.bloqueios, ...p.ocupados].map((o) => ({ prof: o.profissional_id, i: new Date(o.inicio).getTime(), f: new Date(o.fim).getTime() }));
  const out: Slot[] = [];
  for (let d = inicioDia; d <= limite; d = somaDias(d, 1)) {
    if (p.feriados.has(d)) continue;
    const dow = diaSemanaBR(d);
    for (const disp of p.disp.filter((x) => x.ativo !== false && x.dia_semana === dow)) {
      const fimJanela = instante(d, disp.fim).getTime(), passo = disp.duracao_min * 60000;
      for (let t = instante(d, disp.inicio).getTime(); t + passo <= fimJanela; t += passo) {
        if (t <= p.agora.getTime()) continue;
        if (ocup.some((o) => o.prof === disp.profissional_id && sobrepoe(t, t + passo, o.i, o.f))) continue;
        out.push({ profissional_id: disp.profissional_id, inicio: new Date(t), fim: new Date(t + passo), duracao_min: disp.duracao_min });
      }
    }
  }
  // Mesmo horário com mais de um profissional: fica um só (o paciente escolhe horário, não pessoa)
  const vistos = new Set<number>();
  return out.sort((a, b) => +a.inicio - +b.inicio).filter((s) => (vistos.has(+s.inicio) ? false : (vistos.add(+s.inicio), true)));
}

/** Escolhe até n opções espalhadas: no máximo 3 por dia (início, meio e fim do expediente), dias em ordem. */
export function escolherOpcoes(slots: Slot[], n: number): Slot[] {
  const porDia = new Map<string, Slot[]>();
  for (const s of slots) { const k = dataBR(s.inicio); porDia.set(k, [...(porDia.get(k) ?? []), s]); }
  const out: Slot[] = [];
  for (const lista of porDia.values()) {
    const pick = lista.length <= 3 ? lista : [lista[0], lista[Math.floor(lista.length / 2)], lista[lista.length - 1]];
    for (const s of pick) { if (out.length < n) out.push(s); }
    if (out.length >= n) break;
  }
  return out;
}

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const horaBR = (d: Date) => new Date(d.getTime() - 3 * 3600000).toISOString().slice(11, 16);
/** "Qua 03/12 · 09:20" (cabe nos 24 caracteres da lista do WhatsApp). */
export function rotuloSlot(d: Date) {
  const iso = dataBR(d);
  return `${DIAS[diaSemanaBR(iso)]} ${iso.slice(8, 10)}/${iso.slice(5, 7)} · ${horaBR(d)}`;
}
/** "quarta-feira, 03/12, às 09:20" para mensagens. */
export function quandoExtenso(d: Date) {
  const iso = dataBR(d);
  const nomes = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
  return `${nomes[diaSemanaBR(iso)]}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}, às ${horaBR(d)}`;
}

/** Id da linha da lista: ag:s:<profissional>:<epoch-min>. */
export const idSlot = (s: Slot) => `ag:s:${s.profissional_id}:${Math.round(+s.inicio / 60000)}`;
export function lerIdSlot(id: string) {
  const m = id.match(/^ag:s:([0-9a-f-]{36}):(\d+)$/);
  return m ? { profissional_id: m[1], inicio: new Date(Number(m[2]) * 60000) } : null;
}

/** Quais lembretes estão devidos agora (cada um uma vez só). Janela compatível com o agendador de 15 em 15 min. */
export type Lembrete = "vespera" | "h1" | "link";
export function lembretesDevidos(inicio: Date, agora: Date, ja: Record<string, unknown>, cfg: { lembrete_vespera: boolean; lembrete_1h: boolean; lembrete_link: boolean }): Lembrete[] {
  const falta = (+inicio - +agora) / 60000; // minutos
  const out: Lembrete[] = [];
  if (cfg.lembrete_vespera && !ja.vespera && falta <= 26 * 60 && falta > 3 * 60) out.push("vespera");
  if (cfg.lembrete_1h && !ja.h1 && falta <= 75 && falta > 25) out.push("h1");
  if (cfg.lembrete_link && !ja.link && falta <= 25 && falta > -10) out.push("link");
  return out;
}

/** A sala de espera libera a entrada X min antes e fecha 60 min depois do fim previsto. */
export function salaAberta(inicio: Date, fim: Date, agora: Date, abreMin: number) {
  return +agora >= +inicio - abreMin * 60000 && +agora <= +fim + 60 * 60000;
}
