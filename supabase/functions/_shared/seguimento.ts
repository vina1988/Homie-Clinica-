/**
 * Motor de seguimento: interpreta a evolução do paciente em tratamento e sugere a conduta terapêutica
 * do próximo período, com base em bula (degraus de titulação) e diretriz (ABESO 2026, blocos do protocolo).
 *
 * É apoio à decisão (Res. CFM 2.454/2026): a conduta é do médico. Divergência exige justificativa registrada.
 * Determinístico e testável; a IA (llm.ts) só interpreta texto livre e redige o resumo, e não pode rebaixar
 * nenhum risco nem trocar a conduta calculada aqui.
 */

export type Farmaco = "tirzepatida" | "semaglutida_2_4" | "liraglutida_3";
export type Conduta =
  | "suspender_e_avaliar" | "pausar" | "reduzir_degrau" | "manter_degrau" | "subir_degrau"
  | "manter_dose_eficaz" | "investigar_adesao" | "reiniciar_titulacao" | "trocar_molecula"
  | "discutir_manutencao" | "resgate_dose_eficaz" | "encaminhar";

/** Degraus de bula. semanas_min: tempo mínimo em cada degrau antes de subir. */
export const DEGRAUS: Record<Farmaco, { mg: number[]; semanas_min: number; eficaz_min_mg: number; unidade: string }> = {
  tirzepatida: { mg: [2.5, 5, 7.5, 10, 12.5, 15], semanas_min: 4, eficaz_min_mg: 5, unidade: "mg/semana" },
  semaglutida_2_4: { mg: [0.25, 0.5, 1, 1.7, 2.4], semanas_min: 4, eficaz_min_mg: 2.4, unidade: "mg/semana" },
  liraglutida_3: { mg: [0.6, 1.2, 1.8, 2.4, 3], semanas_min: 1, eficaz_min_mg: 3, unidade: "mg/dia" },
};
export const NOME_FARMACO: Record<Farmaco, string> = { tirzepatida: "tirzepatida", semaglutida_2_4: "semaglutida 2,4 mg", liraglutida_3: "liraglutida 3 mg" };

export interface DadosSeguimento {
  farmaco: Farmaco | null;
  dose_atual_mg: number | null;
  semanas_no_degrau: number;          // semanas consecutivas na dose atual
  semanas_tratamento: number;
  semanas_na_dose_eficaz: number;     // semanas em dose ≥ eficaz_min
  doses_ultimas_4s: number;           // aplicações registradas nas últimas 4 semanas (semanal: esperado 4)
  semanas_sem_aplicar: number;        // semanas consecutivas sem dose até hoje
  perda_total_pct: number;            // positivo = perdeu
  ritmo_pct_semana: number | null;    // positivo = perdendo
  reganho_pct_nadir: number;
  sintomas_14d: { codigo: string; intensidade?: number | null; gravidade: string }[];
  semanas_sintoma_gi_21d: number;
  humor: number | null;
  etapa: string;                      // em_tratamento | manutencao | pausado
  imc_inicial: number | null;
  cenarios: string[];                 // dm2, dcv, aos, pre_diabetes...
  receita_vence_em_dias: number | null;
}

export interface Achado { codigo: string; texto: string; nivel: "alerta" | "atencao" | "info" | "positivo"; referencias: string[] }
export interface Parecer {
  versao: string;
  achados: Achado[];
  conduta: Conduta;
  conduta_texto: string;
  dose_sugerida_mg: number | null;
  racional: string;
  alternativas: { conduta: Conduta; texto: string }[];
  acoes_complementares: string[];
  referencias: string[];
  prioridade: "urgente" | "alta" | "normal" | "baixa";
  limitacoes: string[];
}

const GI = ["nausea_leve", "constipacao", "diarreia_leve", "vomitos_persistentes"];
const fmt = (n: number) => String(n).replace(".", ",");

export function degrauVizinho(f: Farmaco, mg: number, passo: 1 | -1): number | null {
  const l = DEGRAUS[f].mg; const i = l.findIndex((x) => Math.abs(x - mg) < 1e-6);
  if (i < 0) return null; const j = i + passo; return j >= 0 && j < l.length ? l[j] : null;
}

export function avaliarSeguimento(d: DadosSeguimento): Parecer {
  const achados: Achado[] = [], acoes: string[] = [], limit: string[] = [];
  const f = d.farmaco, cfg = f ? DEGRAUS[f] : null, dose = d.dose_atual_mg;
  const max = cfg ? cfg.mg[cfg.mg.length - 1] : null;
  const subir = f && dose != null ? degrauVizinho(f, dose, 1) : null;
  const descer = f && dose != null ? degrauVizinho(f, dose, -1) : null;
  const adesao = Math.round((d.doses_ultimas_4s / 4) * 100);

  // ---------- leitura dos dados (achados) ----------
  const sinais = d.sintomas_14d.filter((s) => ["sinal_alerta", "grave"].includes(s.gravidade));
  const giIntenso = d.sintomas_14d.some((s) => GI.includes(s.codigo) && (s.intensidade ?? 0) >= 3);
  const giModerado = d.sintomas_14d.some((s) => GI.includes(s.codigo) && (s.intensidade ?? 0) === 2);
  if (sinais.length) achados.push({ codigo: "SINAL_ALERTA", texto: `Evento grave ou sinal de alerta nos últimos 14 dias (${sinais.map((s) => s.codigo).join(", ")}).`, nivel: "alerta", referencias: ["B7"] });
  if (giIntenso) achados.push({ codigo: "GI_INTENSO", texto: "Sintoma gastrointestinal que impediu a rotina.", nivel: "alerta", referencias: ["B7", "bula"] });
  else if (d.semanas_sintoma_gi_21d >= 2) achados.push({ codigo: "GI_PERSISTENTE", texto: `Sintoma gastrointestinal em ${d.semanas_sintoma_gi_21d} das últimas 3 semanas${giModerado ? ", atrapalhando o dia a dia" : ""}.`, nivel: "atencao", referencias: ["B7"] });
  if (d.semanas_sem_aplicar >= 2) achados.push({ codigo: "INTERRUPCAO", texto: `${d.semanas_sem_aplicar} semanas seguidas sem aplicação registrada.`, nivel: "atencao", referencias: ["bula", "B6"] });
  else if (adesao < 75) achados.push({ codigo: "ADESAO_BAIXA", texto: `Adesão de ${adesao}% nas últimas 4 semanas (${d.doses_ultimas_4s} de 4 doses).`, nivel: "atencao", referencias: ["B6"] });
  if (d.reganho_pct_nadir >= 2) achados.push({ codigo: "REGANHO", texto: `Reganho de ${fmt(d.reganho_pct_nadir)}% acima do menor peso.`, nivel: "alerta", referencias: ["ABESO R12", "B8"] });
  if ((d.ritmo_pct_semana ?? 0) > 1.5) achados.push({ codigo: "PERDA_RAPIDA", texto: `Perda de ${fmt(d.ritmo_pct_semana!)}% por semana nas últimas semanas (risco de perda de massa magra e colelitíase).`, nivel: "atencao", referencias: ["ABESO R28", "B7"] });
  if (d.humor != null && d.humor <= 4) achados.push({ codigo: "HUMOR_BAIXO", texto: `Humor ${d.humor}/10 no último check-in.`, nivel: "atencao", referencias: ["B3"] });
  const respostaAvaliavel = d.semanas_na_dose_eficaz >= 12;
  const respostaInsuf = respostaAvaliavel && d.perda_total_pct < 5;
  if (respostaInsuf) achados.push({ codigo: "RESPOSTA_INSUFICIENTE", texto: `Perda de ${fmt(d.perda_total_pct)}% após ${d.semanas_na_dose_eficaz} semanas em dose eficaz (critério: ≥ 5% em 12 semanas).`, nivel: "alerta", referencias: ["ABESO R7", "B6"] });
  if (d.perda_total_pct >= 10) achados.push({ codigo: "CONTROLE", texto: `Perda de ${fmt(d.perda_total_pct)}% do peso inicial (obesidade controlada pela diretriz).`, nivel: "positivo", referencias: ["ABESO R7", "ABESO R8"] });
  else if (d.perda_total_pct >= 5) achados.push({ codigo: "RESPOSTA", texto: `Perda de ${fmt(d.perda_total_pct)}% do peso inicial (resposta clinicamente significativa).`, nivel: "positivo", referencias: ["ABESO R7"] });
  if (d.receita_vence_em_dias != null && d.receita_vence_em_dias <= 10) achados.push({ codigo: "RECEITA", texto: d.receita_vence_em_dias < 0 ? "Receita vencida." : `Receita vence em ${d.receita_vence_em_dias} dia(s).`, nivel: "atencao", referencias: ["RDC 973/2025"] });
  if (!f || dose == null) limit.push("Sem fármaco ou dose registrada: a sugestão de titulação não se aplica.");
  if (d.doses_ultimas_4s === 0 && d.semanas_sem_aplicar === 0) limit.push("Sem registro de doses no período: adesão não avaliável.");

  // ---------- conduta (precedência clínica) ----------
  let conduta: Conduta = "manter_degrau", dose_sug = dose, texto = "", racional = "", prioridade: Parecer["prioridade"] = "baixa";
  const refs = new Set<string>();
  const alt: Parecer["alternativas"] = [];

  if (sinais.length) {
    conduta = "suspender_e_avaliar"; dose_sug = null; prioridade = "urgente";
    texto = "Suspender a aplicação e avaliar o paciente agora";
    racional = "Sinal de alerta ou evento grave tem precedência sobre qualquer ajuste de dose: suspender e investigar (pancreatite, colecistopatia, desidratação, hipoglicemia, conforme o evento).";
    ["B7", "bula"].forEach((r) => refs.add(r));
  } else if (d.etapa === "pausado") {
    conduta = d.semanas_sem_aplicar >= 2 ? "reiniciar_titulacao" : "manter_degrau";
    dose_sug = f ? cfg!.mg[0] : null; prioridade = "normal";
    texto = f ? `Ao retomar, reiniciar em ${fmt(cfg!.mg[0])} ${cfg!.unidade} e titular de novo` : "Definir retomada";
    racional = "Após interrupção de várias semanas, a bula orienta considerar reiniciar a titulação para reduzir efeitos gastrointestinais.";
    refs.add("bula");
  } else if (giIntenso) {
    conduta = descer ? "reduzir_degrau" : "manter_degrau"; dose_sug = descer ?? dose; prioridade = "alta";
    texto = descer ? `Voltar ao degrau anterior (${fmt(descer)} ${cfg!.unidade}) até melhora` : "Manter a dose inicial e tratar os sintomas";
    racional = "Intolerância que impede a rotina: a bula permite voltar ao degrau anterior ou adiar o aumento; reavaliar em 1–2 semanas antes de nova tentativa.";
    ["bula", "B7"].forEach((r) => refs.add(r));
    alt.push({ conduta: "manter_degrau", texto: "Manter o degrau com medidas sintomáticas, se o paciente preferir" });
  } else if (d.semanas_sem_aplicar >= 2) {
    conduta = "reiniciar_titulacao"; dose_sug = descer ?? (f ? cfg!.mg[0] : null); prioridade = "normal";
    texto = f ? `Retomar em degrau menor (${fmt(dose_sug!)} ${cfg!.unidade}) e entender o motivo da interrupção` : "Entender o motivo da interrupção";
    racional = "Interrupção de 2 semanas ou mais aumenta o risco de intolerância ao voltar na mesma dose; a bula orienta considerar retomar em dose menor.";
    ["bula", "B6"].forEach((r) => refs.add(r));
  } else if (d.reganho_pct_nadir >= 2) {
    prioridade = "alta"; ["ABESO R12", "B8"].forEach((r) => refs.add(r));
    if (adesao < 75) { conduta = "investigar_adesao"; texto = "Investigar a falha de adesão antes de qualquer ajuste"; racional = "Reganho com adesão baixa: a causa provável é a falta de aplicação (custo, acesso, efeito adverso)."; }
    else if (d.etapa === "manutencao" && f && dose != null && dose < (max ?? dose)) { conduta = "resgate_dose_eficaz"; dose_sug = subir; texto = `Regra de resgate: voltar ao degrau acima (${fmt(subir!)} ${cfg!.unidade})`; racional = "Reganho na manutenção com dose reduzida: a diretriz prevê voltar à dose eficaz anterior (regra de resgate)."; }
    else { conduta = "manter_dose_eficaz"; texto = "Manter a dose e revisar alimentação, sono, atividade física e medicamentos que engordam"; racional = "Reganho com boa adesão na dose atual: revisar fatores de estilo de vida e considerar consulta; trocar de molécula se persistir."; alt.push({ conduta: "trocar_molecula", texto: "Considerar trocar de molécula se o reganho persistir" }); }
  } else if (respostaInsuf) {
    prioridade = "alta"; ["ABESO R7", "B6"].forEach((r) => refs.add(r));
    if (subir && dose! < (max ?? 0)) { conduta = "subir_degrau"; dose_sug = subir; texto = `Subir para ${fmt(subir)} ${cfg!.unidade}`; racional = "Resposta insuficiente com espaço para subir a dose e boa tolerância: titular até a dose máxima tolerada antes de trocar."; }
    else if (f === "semaglutida_2_4" || f === "liraglutida_3") { conduta = "trocar_molecula"; dose_sug = 2.5; texto = "Trocar para tirzepatida, iniciando em 2,5 mg/semana"; racional = "Resposta insuficiente na dose máxima tolerada: a diretriz orienta rever o plano; a troca para molécula de maior eficácia é a alternativa usual."; alt.push({ conduta: "encaminhar", texto: (d.imc_inicial ?? 0) >= 35 ? "Discutir cirurgia bariátrica (IMC ≥ 35 com comorbidade ou ≥ 40)" : "Encaminhar para avaliação especializada" }); }
    else { conduta = "encaminhar"; dose_sug = dose; texto = (d.imc_inicial ?? 0) >= 35 ? "Discutir cirurgia bariátrica ou terapia combinada" : "Rever diagnóstico e plano com especialista"; racional = "Resposta insuficiente na dose máxima de tirzepatida."; }
  } else if ((d.ritmo_pct_semana ?? 0) > 1.5) {
    conduta = "manter_degrau"; prioridade = "normal"; texto = `Não subir: manter ${fmt(dose ?? 0)} ${cfg?.unidade ?? ""}`; ["ABESO R28"].forEach((r) => refs.add(r));
    racional = "Perda acima de 1,5% por semana: não acelerar a titulação; priorizar proteína em todas as refeições e treino de força para preservar massa magra.";
  } else if (d.semanas_sintoma_gi_21d >= 2) {
    conduta = "manter_degrau"; prioridade = "normal"; texto = `Manter ${fmt(dose ?? 0)} ${cfg?.unidade ?? ""} e adiar o próximo degrau`; ["bula", "B7"].forEach((r) => refs.add(r));
    racional = "Sintoma persistente: adiar o aumento até a tolerância melhorar, conforme bula; reforçar fracionamento das refeições e hidratação.";
  } else if (d.perda_total_pct >= 10 && d.semanas_tratamento >= 24 && d.etapa === "em_tratamento") {
    conduta = "discutir_manutencao"; prioridade = "baixa"; ["ABESO R8", "ABESO R12", "B8"].forEach((r) => refs.add(r));
    texto = "Discutir a fase de manutenção (manter a dose eficaz; redução só com regra de resgate)";
    racional = "Perda ≥ 10% sustentada: obesidade controlada. A diretriz recomenda tratamento contínuo; a interrupção leva a reganho na maioria dos pacientes.";
  } else if (f && dose != null && subir && d.semanas_no_degrau >= cfg!.semanas_min && (dose < cfg!.eficaz_min_mg || d.perda_total_pct < 5 || (d.ritmo_pct_semana ?? 0) < 0.25)) {
    conduta = "subir_degrau"; dose_sug = subir; prioridade = "normal"; ["bula", "B6"].forEach((r) => refs.add(r));
    texto = `Subir para ${fmt(subir)} ${cfg!.unidade}`;
    racional = dose < cfg!.eficaz_min_mg
      ? `${d.semanas_no_degrau} semanas no degrau atual, sem limitação de tolerância e ainda abaixo da dose de manutenção da bula.`
      : "Boa tolerância e perda abaixo do esperado ou estabilizada: há espaço para titular.";
    alt.push({ conduta: "manter_degrau", texto: "Manter a dose se o paciente preferir ou se a perda estiver adequada" });
  } else if (f && dose != null) {
    conduta = d.semanas_no_degrau >= cfg!.semanas_min && dose >= cfg!.eficaz_min_mg ? "manter_dose_eficaz" : "manter_degrau"; prioridade = "baixa"; refs.add("bula");
    texto = `Manter ${fmt(dose)} ${cfg!.unidade}`;
    racional = d.semanas_no_degrau < cfg!.semanas_min ? `Ainda há ${cfg!.semanas_min - d.semanas_no_degrau} semana(s) até completar o tempo mínimo no degrau.` : "Resposta e tolerância adequadas na dose atual.";
  } else { conduta = "encaminhar"; texto = "Sem fármaco em uso: seguir plano de estilo de vida"; racional = "Não há dose para ajustar."; dose_sug = null; }

  // ---------- ações complementares (multidisciplinar) ----------
  if (achados.some((a) => a.codigo === "HUMOR_BAIXO")) acoes.push("Oferecer psicologia; aplicar PHQ-9 no próximo contato (B3).");
  if (achados.some((a) => ["PERDA_RAPIDA", "CONTROLE"].includes(a.codigo)) || d.perda_total_pct >= 5) acoes.push("Reforçar proteína em todas as refeições e treino de força 2–3×/semana (ABESO R2, R3).");
  if (achados.some((a) => a.codigo.startsWith("GI"))) acoes.push("Orientar refeições menores, evitar gordura e comer devagar; hidratação; laxante se constipação.");
  if (achados.some((a) => ["ADESAO_BAIXA", "INTERRUPCAO"].includes(a.codigo))) acoes.push("Perguntar a barreira: custo, acesso na farmácia, medo de efeito, técnica de aplicação.");
  if (achados.some((a) => a.codigo === "RECEITA")) acoes.push("Renovar a receita (validade de 90 dias).");
  if (d.cenarios.includes("dm2") && conduta === "subir_degrau") acoes.push("DM2: revisar sulfonilureia/insulina ao subir a dose (risco de hipoglicemia).");
  if (conduta === "subir_degrau" || conduta === "trocar_molecula") acoes.push("Nova receita com o degrau atualizado; avisar o paciente no WhatsApp com a orientação de aplicação.");

  return {
    versao: "seguimento-v0.1-2026-11",
    achados, conduta, conduta_texto: texto, dose_sugerida_mg: dose_sug ?? null, racional, alternativas: alt,
    acoes_complementares: acoes, referencias: [...refs], prioridade, limitacoes: limit,
  };
}

export const CONDUTAS: Record<Conduta, string> = {
  suspender_e_avaliar: "Suspender e avaliar", pausar: "Pausar", reduzir_degrau: "Reduzir um degrau", manter_degrau: "Manter o degrau",
  subir_degrau: "Subir um degrau", manter_dose_eficaz: "Manter a dose eficaz", investigar_adesao: "Investigar adesão", reiniciar_titulacao: "Reiniciar a titulação",
  trocar_molecula: "Trocar de molécula", discutir_manutencao: "Discutir manutenção", resgate_dose_eficaz: "Resgate: voltar à dose eficaz", encaminhar: "Encaminhar / rever plano",
};
