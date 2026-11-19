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
  meta_5_10: "Meta de perda de 5–10% (ABESO R7 admite metas menores em IMC mais baixo)",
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
    referencias: ["ABESO R4", "ABESO R7", "Bula Anvisa", "Anvisa 05/2026 (Wegovy 7,2 mg)", "CEM art. 58"],
  },
  FLEX_AVALIACAO_REMOTA: {
    codigo: "FLEX_AVALIACAO_REMOTA", etapa: "Avaliação inicial",
    padrao_ouro: "Avaliação com composição corporal e função muscular (ABESO, base da R2).",
    pratica_homie: "Questionário e escalas por WhatsApp; cintura autoaferida e peso por foto, sem bioimpedância.",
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
