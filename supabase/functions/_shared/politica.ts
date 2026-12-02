/**
 * Política de flexibilização da jornada Homie em relação ao padrão ouro.
 *
 * Padrão ouro = Diretriz ABESO 2026 (R1–R32) para farmacoterapia, bula Anvisa para
 * contraindicações e dose, Res. CFM 2.314/2022 para presencial × telemedicina.
 *
 * Cada flexibilização gera um DESVIO registrado na avaliação: padrão ouro, prática Homie,
 * salvaguardas e referências. A política é versionada e precisa de aprovação do diretor
 * técnico antes do lançamento; com uma regra desligada, o motor volta ao padrão ouro.
 *
 * Nunca flexibilizáveis (não aparecem aqui de propósito): contraindicações de bula,
 * sinais de alerta, manipulados (ABESO R32), associação de dois agonistas de GLP-1,
 * dose acima da bula para a faixa de IMC.
 */

export type ModoPresencial = "cfm_180d" | "hibrido" | "lei_14510";

export interface Politica {
  versao: string;
  aprovada_por: string | null; // nome e CRM do diretor técnico; null = rascunho
  aprovada_em: string | null;
  regras: {
    imc27_sem_comorbidade: boolean;
    avaliacao_remota: boolean;
    exames_postergados: boolean;
    sincrona_no_lugar_presencial: boolean;
    sarcopenia_remota: boolean;
  };
  presencial: { modo: ModoPresencial; alerta_dias: number; limite_dias: number };
  /** Teto de dose na faixa flexibilizada (mg/semana). */
  teto_dose_flex_mg: Record<string, number>;
  /** Perda mínima (%) em 12 semanas na dose plena para continuar na faixa flexibilizada. */
  perda_minima_12s_flex_pct: number;
}

export const POLITICA_HOMIE: Politica = {
  versao: "politica-flex-v0.1-2026-11",
  aprovada_por: null,
  aprovada_em: null,
  regras: {
    imc27_sem_comorbidade: true,
    avaliacao_remota: true,
    exames_postergados: true,
    sincrona_no_lugar_presencial: true,
    sarcopenia_remota: true,
  },
  // Decisão pendente com o jurídico (opções A/B/C do documento da jornada). Rascunho: híbrido.
  presencial: { modo: "hibrido", alerta_dias: 150, limite_dias: 180 },
  teto_dose_flex_mg: { semaglutida_2_4: 2.4 },
  perda_minima_12s_flex_pct: 5,
};

export type Salvaguarda =
  | "video_primeira_consulta"
  | "tcle_fora_da_bula"
  | "justificativa_medica"
  | "exames_antes_da_receita"
  | "teto_dose"
  | "meta_5_10"
  | "reavaliar_12s_suspender"
  | "registrar_sem_bioimpedancia"
  | "cintura_guiada"
  | "registrar_motivo_video"
  | "exames_ate_primeiro_retorno"
  | "teste_sentar_levantar_video"
  | "agendar_presencial";

export const SALVAGUARDA_TEXTO: Record<Salvaguarda, string> = {
  video_primeira_consulta: "Primeira consulta por vídeo, não assíncrona",
  tcle_fora_da_bula: "TCLE específico de uso fora da bula aceito antes da receita",
  justificativa_medica: "Justificativa clínica escrita pelo médico no prontuário",
  exames_antes_da_receita: "Exames basais antes da primeira receita",
  teto_dose: "Teto de dose da faixa (semaglutida até 2,4 mg; nunca 7,2 mg)",
  meta_5_10: "Meta de perda de 5–10% (decisão de protocolo Homie; ABESO R7 recomenda considerar 10% ou mais para a maioria)",
  reavaliar_12s_suspender: "Sem 5% de perda em 12 semanas na dose plena: suspender, não subir",
  registrar_sem_bioimpedancia: "Registrar que não houve medida de composição corporal",
  cintura_guiada: "Cintura autoaferida com orientação (fita no umbigo, expiração)",
  registrar_motivo_video: "Registrar por que o vídeo bastou ou converter em presencial",
  exames_ate_primeiro_retorno: "Exames até o primeiro retorno; sem exame, não sobe o degrau",
  teste_sentar_levantar_video: "Teste de sentar e levantar 5 vezes observado por vídeo",
  agendar_presencial: "Agendar consulta presencial com o médico assistente",
};

/** Salvaguardas que bloqueiam a receita enquanto não forem cumpridas. */
export const SALVAGUARDAS_BLOQUEANTES: Salvaguarda[] = [
  "video_primeira_consulta", "tcle_fora_da_bula", "justificativa_medica", "exames_antes_da_receita",
];

export interface Desvio {
  codigo: string;
  etapa: string;
  padrao_ouro: string;
  pratica_homie: string;
  salvaguardas: Salvaguarda[];
  referencias: string[];
  politica_versao: string;
}

type ModeloDesvio = Omit<Desvio, "politica_versao">;

export const DESVIOS: Record<string, ModeloDesvio> = {
  FLEX_IMC27_SEM_COMORB: {
    codigo: "FLEX_IMC27_SEM_COMORB", etapa: "Indicação",
    padrao_ouro: "Farmacoterapia com IMC ≥ 30 ou ≥ 27 com complicação relacionada à adiposidade (ABESO R4, Classe I, Nível A; bula).",
    pratica_homie: "IMC 27–29,9 sem comorbidade elegível por decisão médica individual: uso fora da bula.",
    salvaguardas: ["video_primeira_consulta", "exames_antes_da_receita", "tcle_fora_da_bula", "justificativa_medica", "meta_5_10", "teto_dose", "reavaliar_12s_suspender"],
    referencias: ["ABESO R4", "ABESO R31", "Bula Anvisa", "Anvisa 05/2026 (Wegovy 7,2 mg)", "CEM art. 58"],
  },
  FLEX_AVALIACAO_REMOTA: {
    codigo: "FLEX_AVALIACAO_REMOTA", etapa: "Avaliação inicial",
    padrao_ouro: "Avaliação com composição corporal e função muscular (ABESO, base da R2).",
    pratica_homie: "Questionário e escalas por WhatsApp; peso informado (foto da balança opcional, pedida pelo médico quando o caso exigir) e cintura autoaferida com orientação, sem bioimpedância.",
    salvaguardas: ["registrar_sem_bioimpedancia", "cintura_guiada"],
    referencias: ["ABESO R2", "ABESO R28"],
  },
  FLEX_SINCRONA_NO_LUGAR_PRESENCIAL: {
    codigo: "FLEX_SINCRONA_NO_LUGAR_PRESENCIAL", etapa: "Critérios de risco",
    padrao_ouro: "Consulta presencial é o padrão ouro; telemedicina é complementar (Res. CFM 2.314/2022, art. 6º, § 1º).",
    pratica_homie: "Teleconsulta por vídeo antes de qualquer receita nos critérios fora do fluxo.",
    salvaguardas: ["registrar_motivo_video"],
    referencias: ["Res. CFM 2.314/2022"],
  },
  FLEX_EXAMES_POSTERGADOS: {
    codigo: "FLEX_EXAMES_POSTERGADOS", etapa: "Exames basais",
    padrao_ouro: "Peso, PA, glicemia, função renal e hepática, lipídeos e Lp(a) no início (ABESO, orientação 4).",
    pratica_homie: "Sem comorbidade e IMC ≥ 30: exames até o primeiro retorno.",
    salvaguardas: ["exames_ate_primeiro_retorno"],
    referencias: ["ABESO (orientação 4)"],
  },
  FLEX_SARCOPENIA_REMOTA: {
    codigo: "FLEX_SARCOPENIA_REMOTA", etapa: "Sarcopenia (≥ 60 anos)",
    padrao_ouro: "Avaliar sarcopenia com força e massa muscular (ABESO R28, Classe I).",
    pratica_homie: "SARC-F e teste de sentar e levantar 5 vezes por vídeo, sem dinamometria.",
    salvaguardas: ["teste_sentar_levantar_video"],
    referencias: ["ABESO R28", "ABESO R29"],
  },
};

export function desvio(codigo: keyof typeof DESVIOS, p: Politica = POLITICA_HOMIE): Desvio {
  return { ...DESVIOS[codigo], politica_versao: p.versao };
}

// ---------------- TCLE de uso fora da bula (faixa flexibilizada) ----------------
export const TCLE_FORA_DA_BULA = {
  versao: "tcle-fora-da-bula-v0.1-2026-11", // rascunho: revisão do advogado pendente
  texto: (primeiroNome: string) =>
    `${primeiroNome ? primeiroNome + ", a" : "A"}ntes da receita, preciso do seu aceite em um ponto importante.\n\n` +
    "Pelo seu peso e altura, você está na faixa de IMC 27 a 29,9 e, até agora, sem doença associada ao peso. Para essa situação, o uso do medicamento *não está previsto na bula* aprovada pela Anvisa nem na diretriz brasileira (ABESO), que indicam o tratamento quando há uma doença associada.\n\n" +
    "Mesmo assim, o médico pode indicar o tratamento, sob responsabilidade dele, se avaliar que o benefício supera o risco. Isso significa:\n" +
    "• os efeitos colaterais são os mesmos da bula (náusea, vômito, intestino preso ou solto e, raramente, pancreatite ou problemas na vesícula);\n" +
    "• a meta é perder de 5% a 10% do peso, junto com alimentação e atividade física;\n" +
    "• se não houver pelo menos 5% de perda em 12 semanas na dose plena, o tratamento é suspenso;\n" +
    "• a alternativa é seguir só com alimentação e atividade física, com o apoio da equipe.\n\n" +
    "Você pode tirar dúvidas com o médico antes de decidir.",
};

export interface EstadoSalvaguardas {
  bloqueantes: Salvaguarda[];
  cumpridas: Salvaguarda[];          // marcadas pelo profissional
  tcle_fora_da_bula_aceito: boolean; // aceite do paciente (consentimentos)
  tem_exames: boolean;               // há exame conferido (confirmado) no prontuário
  teve_video: boolean;               // atendimento por vídeo assinado
  excecoes?: Salvaguarda[];          // salvaguardas com exceção aprovada e válida
}

/** Salvaguardas que admitem exceção aprovada por superior clínico. TCLE (consentimento) e justificativa médica nunca. */
export const SALVAGUARDAS_EXCEPCIONAVEIS: Salvaguarda[] = ["exames_antes_da_receita", "video_primeira_consulta"];

/** Por que cada trava existe e o que fazer, para a equipe agir sem precisar perguntar. */
export const SALVAGUARDA_ACAO: Partial<Record<Salvaguarda, { motivo: string; como: string }>> = {
  exames_antes_da_receita: {
    motivo: "Antes da primeira receita, a política Homie exige exames basais (ABESO, orientação 4: glicemia ou HbA1c, função renal e hepática, lipídeos e Lp(a)) para checar contraindicações e riscos do GLP-1: pancreatite, doença renal, hepatopatia, diabetes não diagnosticado e risco de hipoglicemia.",
    como: "Libera quando houver ao menos um exame conferido com coleta nos últimos 6 meses. Laudos antigos ficam no histórico, mas não liberam. Confira os laudos recebidos, peça exames recentes ao paciente ou, se clinicamente justificável, peça exceção ao líder clínico.",
  },
  video_primeira_consulta: {
    motivo: "A primeira prescrição exige consulta síncrona por vídeo (não só questionário), conforme a política Homie e a Res. CFM 2.314/2022.",
    como: "Libera quando houver atendimento por vídeo assinado. Agende a teleconsulta pela Agenda.",
  },
  tcle_fora_da_bula: {
    motivo: "IMC 27 a 29,9 sem comorbidade é uso fora da bula: o paciente precisa aceitar o termo específico antes da receita.",
    como: "Envie o TCLE pelo WhatsApp; libera com o aceite do paciente. Não admite exceção.",
  },
  justificativa_medica: {
    motivo: "Uso fora da bula exige justificativa clínica escrita pelo médico no prontuário (CEM art. 58 e política Homie).",
    como: "O médico escreve a justificativa (mínimo de 40 caracteres) neste quadro.",
  },
};

/** Salvaguardas ainda pendentes para liberar a receita. TCLE, exames e vídeo são verificados nos dados; o resto, marcado pelo médico. */
export function pendenciasReceita(e: EstadoSalvaguardas): Salvaguarda[] {
  const ok = new Set(e.cumpridas);
  if (e.tcle_fora_da_bula_aceito) ok.add("tcle_fora_da_bula");
  if (e.tem_exames) ok.add("exames_antes_da_receita");
  if (e.teve_video) ok.add("video_primeira_consulta");
  for (const x of e.excecoes ?? []) if (SALVAGUARDAS_EXCEPCIONAVEIS.includes(x)) ok.add(x);
  return e.bloqueantes.filter((s) => !ok.has(s));
}

/** Teto de dose na faixa flexibilizada. Devolve o motivo do bloqueio ou null. */
export function checarDoseFlex(farmaco: string, doseMg: number, faixaFlex: boolean, p: Politica = POLITICA_HOMIE): string | null {
  if (!faixaFlex) return null;
  const teto = p.teto_dose_flex_mg[farmaco];
  return teto != null && doseMg > teto
    ? `Faixa flexibilizada (IMC 27–29,9 sem comorbidade): dose máxima ${teto} mg para ${farmaco}. Acima disso não há indicação em bula para a faixa.`
    : null;
}
