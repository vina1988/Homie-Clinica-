/**
 * Indicador-guia do modelo: perda ≥ 5% em 24 semanas, sem evento adverso grave, ainda ativo.
 * (A fila "Meu dia (enfermagem)" saiu do console em 03/12/2026: tarefas, alertas e reengajamento cobrem o mesmo.)
 */
export type DadosIndicador = { paciente_id: string; inicio: string; ativo: boolean; peso_inicial: number | null; peso_24s: number | null; ea_grave: boolean };

/** Indicador-guia: entre quem completou 24 semanas, % com perda ≥ 5%, sem evento grave e ainda ativo. Puro. */
export function indicadorGuia(lista: DadosIndicador[]) {
  const elegiveis = lista.filter((x) => x.peso_inicial && x.peso_inicial > 0);
  const sucesso = elegiveis.filter((x) => x.ativo && !x.ea_grave && x.peso_24s !== null && ((x.peso_inicial! - x.peso_24s) / x.peso_inicial!) * 100 >= 5);
  return { elegiveis: elegiveis.length, sucesso: sucesso.length, pct: elegiveis.length ? Math.round((1000 * sucesso.length) / elegiveis.length) / 10 : null };
}
