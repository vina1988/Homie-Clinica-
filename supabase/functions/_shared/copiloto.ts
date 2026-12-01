/**
 * Copiloto da enfermagem (modelo híbrido, Etapa 3): resumo e rascunho de mensagem a partir de dados
 * estruturados, sem IA generativa (determinístico, auditável). O enfermeiro decide e edita antes de enviar.
 * E o indicador-guia do modelo: perda ≥ 5% em 24 semanas, sem evento adverso grave, ainda ativo.
 */
export type LinhaFila = {
  paciente_id: string; nome: string | null; etapa: string; tarefa_max: number | null; tarefas_abertas: number;
  ea_max: number | null; ultimo_checkin: string | null; humor: number | null; perda_pct: number | null;
  sem_resposta_21d: number; ia_pendentes: number; risco: number;
};

const dias = (iso: string | null, agora: Date) => (iso ? Math.floor((+agora - +new Date(iso)) / 86400000) : null);
const primeiro = (n: string | null) => (n ?? "").trim().split(/\s+/)[0] || "tudo bem";

export function resumoCopiloto(l: LinhaFila, agora = new Date()) {
  const motivos: string[] = [];
  if ((l.tarefa_max ?? 0) >= 4) motivos.push("tarefa urgente aberta");
  else if ((l.tarefa_max ?? 0) === 3) motivos.push("tarefa de prioridade alta aberta");
  if ((l.ea_max ?? 0) >= 3) motivos.push("evento adverso grave nos últimos 14 dias");
  else if ((l.ea_max ?? 0) === 2) motivos.push("evento adverso moderado nos últimos 14 dias");
  const d = dias(l.ultimo_checkin, agora);
  if (d === null) motivos.push("nunca respondeu check-in");
  else if (d > 10) motivos.push(`sem check-in há ${d} dias`);
  if (l.humor !== null && Number(l.humor) <= 4) motivos.push(`humor ${l.humor}/10 no último check-in`);
  if (l.sem_resposta_21d >= 2) motivos.push(`${l.sem_resposta_21d} check-ins sem resposta em 3 semanas`);
  if (l.ia_pendentes > 0) motivos.push(`${l.ia_pendentes} resposta(s) da IA aguardando validação`);
  const n = primeiro(l.nome);
  // Rascunho pelo motivo principal; o enfermeiro edita antes de enviar
  let rascunho: string;
  if ((l.ea_max ?? 0) >= 2) rascunho = `Oi, ${n}! Aqui é da equipe de enfermagem. Vi que você teve um sintoma nos últimos dias. Como está agora? Conseguiu se alimentar e beber água normalmente?`;
  else if (l.humor !== null && Number(l.humor) <= 4) rascunho = `Oi, ${n}! Aqui é da equipe de enfermagem. Notei que a semana não foi das melhores no seu check-in. Quer conversar um pouco sobre como você está se sentindo?`;
  else if (d === null || d > 10 || l.sem_resposta_21d >= 2) rascunho = `Oi, ${n}! Aqui é da equipe de enfermagem. Sentimos sua falta nos check-ins. Está tudo bem com o tratamento? Se algo estiver difícil, me conta que a gente ajusta junto.`;
  else rascunho = `Oi, ${n}! Aqui é da equipe de enfermagem, passando para saber como você está com o tratamento. Alguma dúvida ou dificuldade nesta semana?`;
  return { motivos, rascunho };
}

export type DadosIndicador = { paciente_id: string; inicio: string; ativo: boolean; peso_inicial: number | null; peso_24s: number | null; ea_grave: boolean };

/** Indicador-guia: entre quem completou 24 semanas, % com perda ≥ 5%, sem evento grave e ainda ativo. Puro. */
export function indicadorGuia(lista: DadosIndicador[]) {
  const elegiveis = lista.filter((x) => x.peso_inicial && x.peso_inicial > 0);
  const sucesso = elegiveis.filter((x) => x.ativo && !x.ea_grave && x.peso_24s !== null && ((x.peso_inicial! - x.peso_24s) / x.peso_inicial!) * 100 >= 5);
  return { elegiveis: elegiveis.length, sucesso: sucesso.length, pct: elegiveis.length ? Math.round((1000 * sucesso.length) / elegiveis.length) / 10 : null };
}
