/**
 * Rastreio periódico de bem-estar (a cada 4 semanas pela régua; modelo híbrido, Etapa 2).
 * Instrumentos:
 *  - PHQ-2 e GAD-2: rastreios breves validados de depressão e ansiedade (ponto de corte ≥ 3);
 *  - comportamento alimentar: 3 perguntas ADAPTADAS para quem usa GLP-1 (não é instrumento validado;
 *    o SCOFF foi evitado porque pergunta de perda de peso, que aqui é o objetivo do tratamento);
 *  - prontidão para exercício: 2 perguntas inspiradas no PAR-Q (sinais de alerta ao esforço e dor articular).
 * Resultado alterado vira tarefa para humano; a IA não responde nada disso.
 */
import type { Questionario, Opcao } from "./questionarios.ts";

const SN: Opcao[] = [{ id: "s", titulo: "Sim", valor: true }, { id: "n", titulo: "Não", valor: false }];
const FREQ: Opcao[] = [
  { id: "0", titulo: "Nenhuma vez", valor: 0 }, { id: "1", titulo: "Vários dias", valor: 1 },
  { id: "2", titulo: "Mais da metade dos dias", valor: 2 }, { id: "3", titulo: "Quase todos os dias", valor: 3 },
];
const CONTROLE: Opcao[] = [
  { id: "0", titulo: "Nunca", valor: 0 }, { id: "1", titulo: "Às vezes", valor: 1 },
  { id: "2", titulo: "Toda semana", valor: 2 }, { id: "3", titulo: "Quase todo dia", valor: 3 },
];

export const RASTREIO_BEM_ESTAR: Questionario = {
  id: "rastreio_bem_estar", versao: 1, dominio: "mental", titulo: "Rastreio de bem-estar",
  itens: [
    { id: "phq2_1", campo: "phq2.0", intro: "São 9 perguntas rápidas. As 4 primeiras são sobre as últimas 2 semanas.", texto: "Com que frequência você teve pouco interesse ou pouco prazer em fazer as coisas?", tipo: "escolha", opcoes: FREQ, bloco: "PHQ-2" },
    { id: "phq2_2", campo: "phq2.1", texto: "E com que frequência se sentiu para baixo, deprimido(a) ou sem esperança?", tipo: "escolha", opcoes: FREQ, bloco: "PHQ-2" },
    { id: "gad2_1", campo: "gad2.0", texto: "Com que frequência se sentiu nervoso(a), ansioso(a) ou muito tenso(a)?", tipo: "escolha", opcoes: FREQ, bloco: "GAD-2" },
    { id: "gad2_2", campo: "gad2.1", texto: "E com que frequência não conseguiu parar ou controlar as preocupações?", tipo: "escolha", opcoes: FREQ, bloco: "GAD-2" },
    { id: "alim_controle", campo: "alimentar.perda_controle", texto: "Nas últimas 4 semanas, você sentiu que perdeu o controle sobre o quanto comia?", tipo: "escolha", opcoes: CONTROLE, bloco: "Comportamento alimentar (adaptado)" },
    { id: "alim_compensa", campo: "alimentar.compensacao", texto: "Nas últimas 4 semanas, você provocou vômito ou usou laxante ou diurético para compensar o que comeu ou para perder peso?", tipo: "sim_nao", opcoes: SN, bloco: "Comportamento alimentar (adaptado)" },
    { id: "alim_restricao", campo: "alimentar.restricao", texto: "E ficou muitas horas sem comer de propósito, para perder peso mais rápido?", tipo: "sim_nao", opcoes: SN, bloco: "Comportamento alimentar (adaptado)" },
    { id: "parq_esforco", campo: "exercicio.alerta_esforco", texto: "Ao fazer esforço, você sentiu dor no peito, falta de ar fora do normal ou tontura?", tipo: "sim_nao", opcoes: SN, bloco: "Prontidão para exercício (PAR-Q adaptado)" },
    { id: "parq_dor", campo: "exercicio.dor_articular", texto: "Tem alguma dor nas articulações ou na coluna que piora com exercício?", tipo: "sim_nao", opcoes: SN, bloco: "Prontidão para exercício (PAR-Q adaptado)" },
  ],
};

export type AcaoRastreio = { tipo: "saude_mental" | "retorno" | "educacao_fisica"; prioridade: "urgente" | "alta" | "normal"; horas: number; descricao: string };

const soma = (v: unknown) => (Array.isArray(v) ? v.reduce((a: number, b) => a + (Number(b) || 0), 0) : 0);

/** Pontua o rastreio e devolve escores + ações para humanos. Puro e testável. */
export function avaliarRastreio(r: Record<string, unknown>) {
  const phq2 = soma(r.phq2), gad2 = soma(r.gad2);
  const al = (r.alimentar ?? {}) as Record<string, unknown>, ex = (r.exercicio ?? {}) as Record<string, unknown>;
  const controle = Number(al.perda_controle ?? 0);
  const acoes: AcaoRastreio[] = [];
  if (al.compensacao === true || al.restricao === true)
    acoes.push({ tipo: "saude_mental", prioridade: "alta", horas: 4, descricao: `Rastreio: comportamento compensatório${al.compensacao === true ? " (vômito/laxante/diurético)" : ""}${al.restricao === true ? " (restrição prolongada de propósito)" : ""}. Contato humano e avaliação de transtorno alimentar; considerar encaminhamento a psicologia.` });
  if (phq2 >= 3) acoes.push({ tipo: "saude_mental", prioridade: "alta", horas: 24, descricao: `Rastreio: PHQ-2 = ${phq2} (positivo, ≥ 3). Aplicar PHQ-9 completo e avaliar risco; considerar encaminhamento a psicologia.` });
  if (gad2 >= 3) acoes.push({ tipo: "saude_mental", prioridade: "normal", horas: 48, descricao: `Rastreio: GAD-2 = ${gad2} (positivo, ≥ 3). Aplicar GAD-7 e avaliar; considerar encaminhamento a psicologia.` });
  if (controle >= 2 && !(al.compensacao === true || al.restricao === true)) acoes.push({ tipo: "saude_mental", prioridade: "normal", horas: 48, descricao: `Rastreio: perda de controle ao comer ${controle === 3 ? "quase todo dia" : "toda semana"}. Avaliar compulsão alimentar.` });
  if (ex.alerta_esforco === true) acoes.push({ tipo: "retorno", prioridade: "alta", horas: 24, descricao: "Rastreio: dor no peito, falta de ar ou tontura ao esforço. Avaliação médica antes de progredir exercício." });
  if (ex.dor_articular === true) acoes.push({ tipo: "educacao_fisica", prioridade: "normal", horas: 72, descricao: "Rastreio: dor articular ou na coluna que piora com exercício. Adaptar orientação de movimento; considerar profissional de educação física do parceiro." });
  return { escores: { phq2, gad2, perda_controle: controle, compensacao: al.compensacao === true, restricao: al.restricao === true, alerta_esforco: ex.alerta_esforco === true, dor_articular: ex.dor_articular === true }, acoes };
}

/** Régua recorrente: devolve o número da rodada se hoje é dia de rastreio (início e intervalo em dias), senão null. */
export function rodadaRecorrente(diaTratamento: number, inicio: number, aCada: number, tolerancia = 1): number | null {
  if (diaTratamento < inicio || aCada <= 0) return null;
  const k = Math.round((diaTratamento - inicio) / aCada);
  return Math.abs(diaTratamento - (inicio + k * aCada)) <= tolerancia ? k : null;
}
