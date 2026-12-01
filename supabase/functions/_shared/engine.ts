/**
 * Motor de regras clínicas — Homie (protocolo v0, nov/2026)
 *
 * Implementa os nós N0–N8 da árvore decisória do protocolo de referência,
 * ancorados nos 7 critérios da OMS (C1–C7), nos 9 blocos do protocolo (B1–B9)
 * e nas recomendações graduadas da Diretriz ABESO 2026 (R1–R32).
 *
 * PRINCÍPIO (Res. CFM 2.454/2026): este motor NÃO decide nem prescreve.
 * Ele classifica, prioriza e sugere; toda conduta e toda prescrição são do médico.
 * O paciente NÃO escolhe o fármaco antes da avaliação (lição Voy/Anvisa).
 *
 * Código puro (sem dependências), roda em Deno (Edge Functions) e Node (testes).
 */

import { POLITICA_HOMIE, SALVAGUARDAS_BLOQUEANTES, desvio, type Desvio, type Politica, type Salvaguarda } from "./politica.ts";

export type Sexo = "F" | "M";
export type Comorbidade =
  | "dm2" | "pre_diabetes" | "has" | "dislipidemia" | "dcv" | "ic"
  | "mash" | "aos" | "oa_joelho" | "drc" | "sop" | "drge" | "hipogonadismo" | "hipotireoidismo";

/** Comorbidades que contam para a faixa IMC 27–29,9 (bula: disglicemia, HAS, dislipidemia, AOS, DCV; ABESO R13–R27).
 *  Refluxo e hipotireoidismo são registrados, mas não qualificam. */
export const COMORB_QUALIFICA: Comorbidade[] = ["dm2", "pre_diabetes", "has", "dislipidemia", "dcv", "ic", "mash", "aos", "oa_joelho", "drc", "sop", "hipogonadismo"];

export interface Respostas {
  idade: number;
  sexo: Sexo;
  peso_kg: number;
  altura_cm: number;
  cintura_cm?: number | null;
  peso_max_vida_kg?: number | null;
  // B2 — bloqueios absolutos
  gestante?: boolean;
  lactante?: boolean;
  planeja_gravidez?: boolean;
  hipersensibilidade_glp1?: boolean;
  ca_medular_tireoide_ou_nem2?: boolean;
  // B2 — fora do fluxo de telemedicina
  dm1?: boolean;
  pancreatite_previa?: boolean;
  colelitiase_sintomatica?: boolean;
  gastroparesia?: boolean;
  bariatrica_ha_meses?: number | null;
  transtorno_alimentar_ativo?: boolean;
  psiquiatrico_instavel?: boolean;
  drc_avancada?: boolean;
  hepatopatia_grave?: boolean;
  usa_insulina_ou_sulfonilureia?: boolean;
  tem_medico_assistente_diabetes?: boolean;
  retinopatia_diabetica?: boolean;
  usa_outro_glp1_prescrito?: boolean;
  usa_glp1_sem_prescricao?: boolean;
  /** Peso antes de iniciar o GLP-1 em uso (ABESO R4: a elegibilidade considera o IMC pré-tratamento). */
  peso_antes_glp1_kg?: number | null;
  // B1 — comorbidades
  comorbidades?: Comorbidade[];
  // B3 — rastreios estruturados
  phq9?: number[];      // 9 itens, 0–3
  scoff?: boolean[];    // 5 itens
  auditc?: number[];    // 3 itens, 0–4
  sarcf?: number[];     // 5 itens, 0–2 (≥ 60 anos; ABESO R28)
  stopbang?: boolean[]; // 8 itens
  // B3 — exames (opcionais no início)
  exames?: {
    hba1c?: number; glicemia_jejum?: number; ast?: number; alt?: number;
    plaquetas?: number; tfg?: number; data_coleta?: string;
  };
  // B3/B7 — medicamentos de cautela
  usa_anticoncepcional_oral?: boolean;
  usa_med_janela_estreita?: boolean; // varfarina, levotiroxina
}

export type Rota =
  | "urgencia"            // risco imediato: contato humano em minutos
  | "bloqueado"           // contraindicação absoluta: não prescrever
  | "nao_elegivel"        // fora do critério antropométrico: estilo de vida
  | "consulta_sincrona"   // critério fora do fluxo: vídeo obrigatório antes
  | "revisao_assincrona"; // elegível, sem bandeiras: revisão médica assíncrona

export type Prioridade = "urgente" | "alta" | "normal" | "baixa";

export interface Flag {
  codigo: string;
  no: string;          // nó da árvore (N1..N8)
  descricao: string;
  severidade: "info" | "cautela" | "fora_fluxo" | "bloqueio" | "urgencia";
  referencias: string[];
}

export interface ResultadoAvaliacao {
  versao_protocolo: string;
  imc: number;
  classe_imc: string;
  rce: number | null; // relação cintura-estatura
  rota: Rota;
  prioridade: Prioridade;
  sla_horas: number;
  flags: Flag[];
  escores: Record<string, number | boolean | null>;
  cenarios: string[];
  sugestao_para_medico: {
    farmacos_primeira_escolha: string[];
    alternativas: string[];
    racional: string;
    exames_sugeridos: string[];
    aviso: string;
  } | null;
  plano_multidisciplinar: { dominio: "nutricional" | "mental" | "fisico"; acao: string; referencias: string[] }[];
  nos: Record<string, string>;
  /** Onde a jornada se afasta do padrão ouro (ABESO, bula, CFM) e com qual salvaguarda. */
  desvios: Desvio[];
  /** Salvaguardas que bloqueiam a receita até serem cumpridas. */
  salvaguardas_bloqueantes: Salvaguarda[];
  politica_versao: string;
}

export const VERSAO_PROTOCOLO = "homie-v0.1-2026-11";

export const imc = (peso: number, alturaCm: number) =>
  Math.round((peso / ((alturaCm / 100) ** 2)) * 10) / 10;

export function classeImc(v: number): string {
  if (v < 18.5) return "baixo_peso";
  if (v < 25) return "eutrofia";
  if (v < 27) return "sobrepeso";
  if (v < 30) return "sobrepeso_27_30";
  if (v < 35) return "obesidade_1";
  if (v < 40) return "obesidade_2";
  return "obesidade_3";
}

const soma = (xs?: number[]) => (xs ?? []).reduce((a, b) => a + (Number(b) || 0), 0);
const conta = (xs?: boolean[]) => (xs ?? []).filter(Boolean).length;

export function escorePHQ9(itens?: number[]) {
  if (!itens) return { total: null, ideacao: false, faixa: null as string | null };
  // Triagem em dois tempos: PHQ-2 (itens 1 e 2) + item 9 sempre; itens 3 a 8 só se PHQ-2 ≥ 3 (Kroenke 2003).
  const def = (i: number) => typeof itens[i] === "number";
  if (def(0) && def(1) && def(8) && ![2, 3, 4, 5, 6, 7].some(def)) {
    const phq2 = (itens[0] || 0) + (itens[1] || 0);
    if (phq2 < 3) return { total: phq2 + (itens[8] || 0), ideacao: itens[8] > 0, faixa: "phq2_negativo" };
    return { total: null, ideacao: itens[8] > 0, faixa: null };
  }
  if (itens.length !== 9 || [0, 1, 2, 3, 4, 5, 6, 7, 8].some((i) => !def(i))) return { total: null, ideacao: def(8) && itens[8] > 0, faixa: null as string | null };
  const total = soma(itens);
  const faixa = total >= 20 ? "grave" : total >= 15 ? "moderadamente_grave" : total >= 10 ? "moderada" : total >= 5 ? "leve" : "minima";
  return { total, ideacao: itens[8] > 0, faixa };
}

export const scoffPositivo = (r?: boolean[]) => (r ? conta(r) >= 2 : false);
export const auditcPositivo = (r: number[] | undefined, sexo: Sexo) =>
  r ? soma(r) >= (sexo === "F" ? 3 : 4) : false;
export const sarcfPositivo = (r?: number[]) => (r ? soma(r) >= 4 : false);
export const stopbangAltoRisco = (r?: boolean[]) => (r ? conta(r) >= 5 : false);

export function fib4(idade: number, ast?: number, alt?: number, plaquetas?: number): number | null {
  if (!ast || !alt || !plaquetas) return null;
  return Math.round(((idade * ast) / (plaquetas * Math.sqrt(alt))) * 100) / 100;
}

/** Avaliação inicial: nós N1 a N6 (N0 é a coleta). */
export function avaliarInicial(r: Respostas, politica: Politica = POLITICA_HOMIE): ResultadoAvaliacao {
  const flags: Flag[] = [];
  const nos: Record<string, string> = { N0: "questionario_completo" };
  const add = (f: Flag) => flags.push(f);
  const com = new Set(r.comorbidades ?? []);

  const vImc = imc(r.peso_kg, r.altura_cm);
  const usaGlp1 = !!r.usa_outro_glp1_prescrito || !!r.usa_glp1_sem_prescricao;
  const imcAntes = usaGlp1 && r.peso_antes_glp1_kg && r.peso_antes_glp1_kg > r.peso_kg ? imc(r.peso_antes_glp1_kg, r.altura_cm) : null;
  const imcEleg = imcAntes ?? vImc;
  const comQ = new Set([...com].filter((c) => COMORB_QUALIFICA.includes(c)));
  const rce = r.cintura_cm ? Math.round((r.cintura_cm / r.altura_cm) * 100) / 100 : null;
  const phq = escorePHQ9(r.phq9);
  const escores: ResultadoAvaliacao["escores"] = {
    phq9: phq.total,
    scoff_positivo: scoffPositivo(r.scoff),
    auditc_positivo: auditcPositivo(r.auditc, r.sexo),
    sarcf_positivo: r.idade >= 60 ? sarcfPositivo(r.sarcf) : null,
    stopbang_alto_risco: r.stopbang ? stopbangAltoRisco(r.stopbang) : null,
    fib4: fib4(r.idade, r.exames?.ast, r.exames?.alt, r.exames?.plaquetas),
  };

  // ---------- Urgência (atravessa todos os nós) ----------
  if (phq.ideacao) {
    add({ codigo: "IDEACAO_SUICIDA", no: "N3", severidade: "urgencia",
      descricao: "PHQ-9 item 9 > 0: contato humano imediato; CVV 188 informado ao paciente.",
      referencias: ["B3", "B7", "OMS C5"] });
  }

  // ---------- N1. Elegibilidade antropométrica (ABESO R4; bula; OMS cobre só ≥30) ----------
  if (imcAntes) add({ codigo: "IMC_ANTES_GLP1", no: "N1", severidade: "info",
    descricao: `Elegibilidade pelo IMC antes do GLP-1 em uso (${imcAntes}; atual ${vImc}). Confirmar o peso inicial (receita, prontuário ou foto).`,
    referencias: ["ABESO R4", "Bula"] });
  const tem27Com = imcEleg >= 27 && comQ.size > 0;
  if (r.idade < 18) {
    add({ codigo: "MENOR_IDADE", no: "N1", severidade: "bloqueio", descricao: "Menor de 18 anos: fora do escopo do serviço.", referencias: ["B2"] });
    nos.N1 = "menor_idade";
  } else if (imcEleg >= 30) nos.N1 = "elegivel_imc30";
  else if (tem27Com) {
    nos.N1 = "elegivel_imc27_comorbidade";
    add({ codigo: "IMC27_30", no: "N1", severidade: "info",
      descricao: "IMC 27–29,9 com comorbidade: coberto por bula e ABESO R4, não pelo guideline da OMS (só ≥ 30). Documentar a comorbidade.",
      referencias: ["ABESO R4", "OMS R1"] });
  } else if (imcEleg >= 27 && politica.regras.imc27_sem_comorbidade) {
    nos.N1 = "elegivel_flex_imc27_sem_comorbidade";
    add({ codigo: "FLEX_IMC27_SEM_COMORB", no: "N1", severidade: "cautela",
      descricao: "IMC 27–29,9 sem comorbidade: fora da ABESO R4 e da bula. Elegível só por decisão médica individual, após vídeo, exames e TCLE de uso fora da bula. Procurar comorbidade não diagnosticada (pré-diabetes, dislipidemia, MASLD, apneia, osteoartrose): se aparecer, o caso volta para a bula.",
      referencias: ["ABESO R4", "Bula", "Política Homie"] });
  } else {
    nos.N1 = "nao_elegivel";
    if (rce && rce > 0.5 && comQ.size > 0) {
      add({ codigo: "ABESO_R5_FORA_TELEMED", no: "N1", severidade: "info",
        descricao: "RCE > 0,5 com complicação e IMC < 27: ABESO R5 (IIb, C) permite, mas a política da operação não trata essa faixa por telemedicina (cintura autoinformada).",
        referencias: ["ABESO R5"] });
    }
  }

  // ---------- N2. Bloqueios absolutos (OMS C5; B2) ----------
  const bloqueios: [boolean | undefined, string, string][] = [
    [r.gestante, "GESTACAO", "Gestação"],
    [r.lactante, "LACTACAO", "Lactação"],
    [r.planeja_gravidez, "PLANEJA_GRAVIDEZ", "Planejamento de gravidez (semaglutida: suspender ≥ 2 meses antes)"],
    [r.hipersensibilidade_glp1, "HIPERSENSIBILIDADE", "Hipersensibilidade a agonista de GLP-1"],
    [r.ca_medular_tireoide_ou_nem2, "CMT_NEM2", "História pessoal/familiar de carcinoma medular de tireoide ou NEM2 (conferir bula Anvisa)"],
  ];
  for (const [v, cod, desc] of bloqueios) {
    if (v) add({ codigo: cod, no: "N2", severidade: "bloqueio", descricao: desc, referencias: ["OMS C5", "B2", "Bula"] });
  }
  nos.N2 = flags.some((f) => f.no === "N2") ? "bloqueado" : "livre";

  // ---------- N3. Fora do fluxo de telemedicina → consulta síncrona (B2, B9) ----------
  const fora: [boolean, string, string, string[]][] = [
    [!!r.dm1, "DM1", "Diabetes tipo 1", ["B2"]],
    [!!r.pancreatite_previa, "PANCREATITE", "Pancreatite prévia", ["B2", "B7"]],
    [!!r.colelitiase_sintomatica, "BILIAR", "Doença biliar sintomática", ["B2"]],
    [!!r.gastroparesia, "GASTROPARESIA", "Gastroparesia ou doença GI grave", ["B2"]],
    [r.bariatrica_ha_meses != null && r.bariatrica_ha_meses < 12 && r.bariatrica_ha_meses > 0, "BARIATRICA_RECENTE", "Cirurgia bariátrica há menos de 12 meses", ["B2"]],
    [!!r.transtorno_alimentar_ativo || scoffPositivo(r.scoff), "TRANSTORNO_ALIMENTAR", "Transtorno alimentar ativo ou SCOFF ≥ 2", ["B3", "ABESO"]],
    [!!r.psiquiatrico_instavel || (phq.total ?? 0) >= 15, "PSIQ_INSTAVEL", "Transtorno psiquiátrico instável ou PHQ-9 ≥ 15", ["B3"]],
    [!!r.drc_avancada, "DRC_AVANCADA", "Doença renal avançada", ["B2"]],
    [!!r.hepatopatia_grave, "HEPATOPATIA", "Hepatopatia grave", ["B2"]],
    [!!r.usa_insulina_ou_sulfonilureia && !r.tem_medico_assistente_diabetes, "HIPOGLICEMIA_RISCO", "Insulina/sulfonilureia sem médico assistente (risco de hipoglicemia)", ["B2", "B7"]],
    [!!r.retinopatia_diabetica, "RETINOPATIA", "Retinopatia diabética (cautela com semaglutida)", ["B2", "Bula"]],
    [!!r.usa_outro_glp1_prescrito, "OUTRO_GLP1", "Já usa outro agonista de GLP-1 (nunca associar dois; ABESO R11)", ["ABESO R11"]],
    [!!r.usa_glp1_sem_prescricao, "GLP1_SEM_RECEITA", "Usa GLP-1 sem prescrição (origem do produto, dose, eventos)", ["B9", "OMS C4"]],
    [r.idade > 75, "IDADE_75", "Idade acima de 75 anos (sarcopenia, polifarmácia)", ["B2", "ABESO R28"]],
    [r.idade >= 60 && sarcfPositivo(r.sarcf), "SARCOPENIA", "SARC-F ≥ 4 em ≥ 60 anos (ABESO R28, classe I)", ["ABESO R28"]],
  ];
  for (const [v, cod, desc, refs] of fora) {
    if (v) add({ codigo: cod, no: "N3", severidade: "fora_fluxo", descricao: desc, referencias: refs });
  }
  nos.N3 = flags.some((f) => f.no === "N3" && f.severidade === "fora_fluxo") ? "consulta_sincrona" : "fluxo_padrao";

  // Cautelas (não mudam a rota, entram na revisão)
  if (r.usa_anticoncepcional_oral) add({ codigo: "ACO_TIRZEPATIDA", no: "N6", severidade: "cautela",
    descricao: "ACO oral: com tirzepatida, método de barreira por 4 semanas após início e após cada aumento de dose.", referencias: ["Bula", "B2"] });
  if (r.usa_med_janela_estreita) add({ codigo: "JANELA_ESTREITA", no: "N6", severidade: "cautela",
    descricao: "Varfarina/levotiroxina: retardo do esvaziamento gástrico; monitorar.", referencias: ["Bula"] });
  if (escores.auditc_positivo) add({ codigo: "ALCOOL", no: "N4", severidade: "cautela",
    descricao: "AUDIT-C positivo: aconselhamento breve e reavaliar.", referencias: ["B3"] });
  if (escores.stopbang_alto_risco) add({ codigo: "AOS_SUSPEITA", no: "N4", severidade: "cautela",
    descricao: "STOP-Bang ≥ 5: alto risco de apneia; polissonografia.", referencias: ["B1"] });
  if (typeof escores.fib4 === "number" && escores.fib4 >= 1.3) add({ codigo: "FIB4_INDETERMINADO", no: "N5", severidade: "cautela",
    descricao: `FIB-4 ${escores.fib4}: ≥ 1,3 sugere investigar fibrose (elastografia).`, referencias: ["B1", "B3"] });

  // ---------- N4. Estadiamento e cenário clínico (B1, B4; OMS C6) ----------
  const cenarios: string[] = [];
  const mapa: [Comorbidade, string][] = [
    ["dcv", "doenca_cardiovascular"], ["ic", "insuficiencia_cardiaca"], ["mash", "mash"],
    ["aos", "apneia_sono"], ["oa_joelho", "osteoartrite_joelho"], ["dm2", "dm2"],
    ["pre_diabetes", "pre_diabetes"], ["drc", "drc"],
  ];
  for (const [c, s] of mapa) if (com.has(c)) cenarios.push(s);
  if (!cenarios.length) cenarios.push("sem_comorbidade_relevante");
  nos.N4 = cenarios.join("+");

  // ---------- N5. Exames ----------
  const examesSugeridos = ["HbA1c", "glicemia de jejum", "perfil lipídico", "creatinina com TFG", "ALT/AST", "plaquetas (FIB-4)"];
  if (r.idade >= 60 || com.has("dm2")) examesSugeridos.push("albuminúria");
  examesSugeridos.push("lipoproteína(a) — uma vez na vida");
  if (r.sexo === "F" && r.idade <= 50) examesSugeridos.push("beta-hCG se houver dúvida");
  nos.N5 = r.exames?.hba1c != null ? "exames_disponiveis" : "exames_para_primeiro_retorno";

  // ---------- Rota e prioridade ----------
  let rota: Rota; let prioridade: Prioridade; let sla: number;
  if (flags.some((f) => f.severidade === "urgencia")) { rota = "urgencia"; prioridade = "urgente"; sla = 0.25; }
  else if (flags.some((f) => f.severidade === "bloqueio")) { rota = "bloqueado"; prioridade = "normal"; sla = 24; }
  else if (nos.N1 === "nao_elegivel") { rota = "nao_elegivel"; prioridade = "baixa"; sla = 48; }
  else if (nos.N3 === "consulta_sincrona") { rota = "consulta_sincrona"; prioridade = "alta"; sla = 24; }
  else if (nos.N1 === "elegivel_flex_imc27_sem_comorbidade") { rota = "consulta_sincrona"; prioridade = "normal"; sla = 48; }
  else { rota = "revisao_assincrona"; prioridade = cenarios[0] === "sem_comorbidade_relevante" ? "normal" : "alta"; sla = prioridade === "alta" ? 12 : 24; }

  // ---------- N6. Sugestão ao médico (B4; ABESO R9, R10, R17) ----------
  let sugestao: ResultadoAvaliacao["sugestao_para_medico"] = null;
  if (rota === "revisao_assincrona" || rota === "consulta_sincrona") {
    const prim = new Set<string>(); const alt = new Set<string>(); const raz: string[] = [];
    if (com.has("dcv")) { prim.add("semaglutida 2,4 mg"); alt.add("tirzepatida"); raz.push("DCV estabelecida: SELECT"); }
    if (com.has("drc") && com.has("dm2")) { prim.add("semaglutida 2,4 mg"); raz.push("DRC + DM2: FLOW"); }
    if (com.has("mash")) { prim.add("semaglutida 2,4 mg"); alt.add("tirzepatida"); raz.push("MASH F2–F3: ESSENCE"); }
    if (com.has("oa_joelho")) { prim.add("semaglutida 2,4 mg"); alt.add("tirzepatida"); raz.push("OA de joelho: STEP 9"); }
    if (com.has("aos")) { prim.add("tirzepatida"); alt.add("semaglutida 2,4 mg"); raz.push("AOS moderada/grave: SURMOUNT-OSA"); }
    if (com.has("ic")) { prim.add("tirzepatida"); prim.add("semaglutida 2,4 mg"); raz.push("ICFEp: SUMMIT, STEP-HFpEF"); }
    if (com.has("dm2") || com.has("pre_diabetes")) { prim.add("tirzepatida"); alt.add("semaglutida 2,4 mg"); raz.push("DM2/pré-diabetes: SURPASS/SURMOUNT; pré-diabetes é ABESO R17 (I, A)"); }
    if (!prim.size) { prim.add("tirzepatida"); prim.add("semaglutida 2,4 mg"); raz.push("Sem comorbidade: alta potência preferida (ABESO R9)"); }
    if (nos.N1 === "elegivel_flex_imc27_sem_comorbidade") raz.push(`Faixa flexibilizada (fora da bula): teto semaglutida ${politica.teto_dose_flex_mg.semaglutida_2_4} mg, meta 5–10%, suspender sem ${politica.perda_minima_12s_flex_pct}% em 12 semanas na dose plena`);
    alt.add("liraglutida 3 mg (custo/acesso; ABESO R10)");
    for (const p of prim) alt.delete(p);
    sugestao = {
      farmacos_primeira_escolha: [...prim], alternativas: [...alt], racional: raz.join("; "),
      exames_sugeridos: examesSugeridos,
      aviso: "Sugestão de apoio (Res. CFM 2.454/2026). A escolha é do médico, após avaliação, considerando disponibilidade, custo e preferência informada.",
    };
    nos.N6 = "aguardando_decisao_medica";
  } else nos.N6 = "nao_aplicavel";

  // ---------- Plano multidisciplinar (OMS C3: estilo de vida é padrão mínimo; ABESO R1–R3, R28) ----------
  const plano: ResultadoAvaliacao["plano_multidisciplinar"] = [
    { dominio: "nutricional", acao: "Aconselhamento nutricional estruturado (padrão cardiometabólico; proteína 1–1,2 g/kg em > 60 anos ou sarcopenia; > 1,4 só com função renal conhecida).", referencias: ["OMS C3", "ABESO R1", "ABESO R2"] },
    { dominio: "fisico", acao: "150–300 min/semana de aeróbico + resistido 2–3x/semana, adaptado.", referencias: ["ABESO R3", "OMS C3"] },
  ];
  if ((phq.total ?? 0) >= 10 || escores.scoff_positivo) plano.push({ dominio: "mental", acao: "Avaliação psicológica antes ou junto do início; terapia comportamental.", referencias: ["OMS R2", "B3"] });
  else plano.push({ dominio: "mental", acao: "Programa comportamental opcional (OMS R2) e PHQ-9 a cada 3 meses.", referencias: ["OMS R2"] });
  if (r.idade >= 60) plano.push({ dominio: "fisico", acao: "Rastreio de sarcopenia mantido; priorizar resistido.", referencias: ["ABESO R28"] });

  // ---------- Desvios do padrão ouro (Política Homie) ----------
  const desvios: Desvio[] = [];
  const tratavel = rota === "revisao_assincrona" || rota === "consulta_sincrona";
  if (tratavel) {
    const flex = nos.N1 === "elegivel_flex_imc27_sem_comorbidade";
    if (flex) desvios.push(desvio("FLEX_IMC27_SEM_COMORB", politica));
    if (politica.regras.avaliacao_remota) desvios.push(desvio("FLEX_AVALIACAO_REMOTA", politica));
    if (nos.N3 === "consulta_sincrona" && politica.regras.sincrona_no_lugar_presencial) desvios.push(desvio("FLEX_SINCRONA_NO_LUGAR_PRESENCIAL", politica));
    if (!flex && comQ.size === 0 && nos.N5 === "exames_para_primeiro_retorno" && politica.regras.exames_postergados) desvios.push(desvio("FLEX_EXAMES_POSTERGADOS", politica));
    if (r.idade >= 60 && politica.regras.sarcopenia_remota) desvios.push(desvio("FLEX_SARCOPENIA_REMOTA", politica));
  }
  const bloqueantes = new Set<Salvaguarda>();
  for (const d of desvios) for (const sg of d.salvaguardas) if (SALVAGUARDAS_BLOQUEANTES.includes(sg)) bloqueantes.add(sg);
  // Com comorbidade, exames antes da receita (padrão ouro mantido).
  if (tratavel && comQ.size > 0 && nos.N5 === "exames_para_primeiro_retorno") bloqueantes.add("exames_antes_da_receita");
  nos.N7 = desvios.length ? `desvios:${desvios.map((d) => d.codigo).join("+")}` : "padrao_ouro";

  return {
    versao_protocolo: VERSAO_PROTOCOLO, imc: vImc, classe_imc: classeImc(vImc), rce,
    rota, prioridade, sla_horas: sla, flags, escores, cenarios, sugestao_para_medico: sugestao,
    plano_multidisciplinar: plano, nos, desvios, salvaguardas_bloqueantes: [...bloqueantes], politica_versao: politica.versao,
  };
}

// ---------------- Titulação (B5; esquemas de bula — conferir bula vigente) ----------------
export const TITULACAO: Record<string, { degraus_mg: number[]; semanas_por_degrau: number; tolerancia_dias_dose_perdida: number }> = {
  semaglutida_2_4: { degraus_mg: [0.25, 0.5, 1.0, 1.7, 2.4], semanas_por_degrau: 4, tolerancia_dias_dose_perdida: 5 },
  tirzepatida: { degraus_mg: [2.5, 5, 7.5, 10, 12.5, 15], semanas_por_degrau: 4, tolerancia_dias_dose_perdida: 4 },
  liraglutida_3: { degraus_mg: [0.6, 1.2, 1.8, 2.4, 3.0], semanas_por_degrau: 1, tolerancia_dias_dose_perdida: 0 },
};

// ---------------- N7. Retorno e resposta (B6, B7; OMS C2) ----------------
export interface DadosRetorno {
  peso_inicial_kg: number;
  peso_atual_kg: number;
  semanas_tratamento: number;
  semanas_na_dose_eficaz: number;
  doses_previstas: number;
  doses_aplicadas: number;
  eventos: string[]; // códigos de EVENTOS
  dias_desde_ultima_presencial: number | null;
  presencial_indicada_pelo_medico?: boolean; // Lei 14.510/2022, art. 26-C: o médico pode indicar a qualquer momento
  /** Paciente com comorbidade, na faixa flexibilizada ou com evento adverso relevante (modo híbrido). */
  exige_presencial_periodica?: boolean;
  /** Paciente na faixa flexibilizada (IMC 27–29,9 sem comorbidade, fora da bula). */
  faixa_flexibilizada?: boolean;
  perda_semanal_pct_ultimas_4s?: number;
  phq9?: number[];
  /** Ganho desde o menor peso registrado (%, positivo = ganho). */
  reganho_pct_nadir?: number;
  /** Quanto os sintomas atrapalharam a semana: 1 pouco, 2 atrapalhou o dia, 3 impediu a rotina. */
  intensidade_sintomas?: 1 | 2 | 3;
  /** Semanas (contando a atual) com sintoma gastrointestinal nas últimas 3. */
  semanas_com_sintoma_gi?: number;
  /** Paciente estava pausado (sem fármaco) no período. */
  em_pausa?: boolean;
}

/** Limiares de seguimento de peso e sintomas (propostos; validar com a direção clínica antes do lançamento). */
export const LIMIARES = { reganho_pct: 2, perda_rapida_pct_semana: 1.5, semanas_sintoma_persistente: 2 };
export const SINTOMAS_GI = ["nausea_leve", "constipacao", "diarreia_leve", "vomitos_persistentes"];

export const EVENTOS: Record<string, { gravidade: "leve" | "moderado" | "grave" | "sinal_alerta"; conduta: string }> = {
  nausea_leve: { gravidade: "leve", conduta: "Medidas dietéticas, hidratação, manter o degrau; reavaliar em 1–2 semanas." },
  constipacao: { gravidade: "leve", conduta: "Fibras, água, laxante se necessário; manter o degrau." },
  diarreia_leve: { gravidade: "leve", conduta: "Hidratação; manter o degrau." },
  vomitos_persistentes: { gravidade: "grave", conduta: "Pausar a dose; hidratação; consulta síncrona em 24 h; função renal se persistir." },
  desidratacao: { gravidade: "grave", conduta: "Pausar; consulta síncrona em 24 h; risco de lesão renal aguda." },
  dor_abdominal_intensa: { gravidade: "sinal_alerta", conduta: "Suspender; avaliação presencial de urgência; lipase (pancreatite)." },
  dor_hipocondrio_ictericia: { gravidade: "sinal_alerta", conduta: "Suspender; avaliação presencial (colecistopatia)." },
  hipoglicemia: { gravidade: "grave", conduta: "Reduzir insulina/sulfonilureia; consulta síncrona." },
  perda_visual_subita: { gravidade: "sinal_alerta", conduta: "Suspender; oftalmologia de urgência (NOIAN)." },
  ideacao_suicida: { gravidade: "sinal_alerta", conduta: "Suspender; contato imediato; CVV 188; encaminhar." },
  nodulo_cervical: { gravidade: "grave", conduta: "Suspender; avaliação presencial." },
  gravidez: { gravidade: "sinal_alerta", conduta: "Suspender imediatamente; pré-natal." },
  reacao_local: { gravidade: "leve", conduta: "Rodiziar locais; observar." },
};

export interface ResultadoRetorno {
  perda_pct: number;
  adesao_pct: number;
  acoes: { codigo: string; descricao: string; prioridade: Prioridade; referencias: string[] }[];
  notificar_vigimed: boolean;
  rota: "urgencia" | "consulta_sincrona" | "revisao_assincrona" | "seguimento_automatico";
}

export function avaliarRetorno(d: DadosRetorno, politica: Politica = POLITICA_HOMIE): ResultadoRetorno {
  const perda = Math.round(((d.peso_inicial_kg - d.peso_atual_kg) / d.peso_inicial_kg) * 1000) / 10;
  const adesao = d.doses_previstas ? Math.round((d.doses_aplicadas / d.doses_previstas) * 100) : 100;
  const acoes: ResultadoRetorno["acoes"] = [];
  let notificar = false;

  for (const e of d.eventos) {
    const ev = EVENTOS[e]; if (!ev) continue;
    const p: Prioridade = ev.gravidade === "sinal_alerta" ? "urgente" : ev.gravidade === "grave" ? "alta" : "normal";
    acoes.push({ codigo: `EA_${e.toUpperCase()}`, descricao: ev.conduta, prioridade: p, referencias: ["B7"] });
    if (ev.gravidade === "grave" || ev.gravidade === "sinal_alerta") notificar = true;
  }
  if (d.phq9 && escorePHQ9(d.phq9).ideacao) acoes.push({ codigo: "IDEACAO", descricao: EVENTOS.ideacao_suicida.conduta, prioridade: "urgente", referencias: ["B7"] });
  if (adesao < 80) acoes.push({ codigo: "ADESAO_BAIXA", descricao: `Adesão ${adesao}%: investigar barreira (custo, efeito, técnica) antes de mudar dose.`, prioridade: "normal", referencias: ["B6", "ABESO"] });
  if (d.faixa_flexibilizada && d.semanas_na_dose_eficaz >= 12 && perda < politica.perda_minima_12s_flex_pct) acoes.push({ codigo: "FLEX_SEM_RESPOSTA_SUSPENDER", descricao: `Faixa flexibilizada (fora da bula) com perda de ${perda}% após ≥ 12 semanas na dose plena: a política recomenda suspender, não subir a dose nem trocar.`, prioridade: "alta", referencias: ["Política Homie", "ABESO (Pergunta 4)"] });
  else if (d.semanas_na_dose_eficaz >= 12 && perda < 5) acoes.push({ codigo: "RESPOSTA_INSUFICIENTE", descricao: `Perda ${perda}% após ≥ 12 semanas na dose eficaz: checar adesão e dose; subir, trocar de molécula ou encaminhar. Gatilho de revisão, não de suspensão automática.`, prioridade: "alta", referencias: ["B6", "ABESO R7"] });
  if ((d.perda_semanal_pct_ultimas_4s ?? 0) > LIMIARES.perda_rapida_pct_semana) acoes.push({ codigo: "PERDA_RAPIDA", descricao: "Perda > 1,5%/semana sustentada: rever dose, proteína e resistido (massa magra).", prioridade: "alta", referencias: ["B7", "ABESO R28"] });
  const gi = d.eventos.filter((e) => SINTOMAS_GI.includes(e));
  if (gi.length && d.intensidade_sintomas === 3) acoes.push({ codigo: "EA_INTENSIDADE_ALTA", descricao: "Sintoma gastrointestinal impediu a rotina: falar com o paciente; considerar manter ou reduzir o degrau e checar hidratação.", prioridade: "alta", referencias: ["B7"] });
  else if (gi.length && (d.semanas_com_sintoma_gi ?? 1) >= LIMIARES.semanas_sintoma_persistente) acoes.push({ codigo: "SINTOMA_PERSISTENTE", descricao: `Sintoma gastrointestinal em ${d.semanas_com_sintoma_gi} semanas seguidas${d.intensidade_sintomas === 2 ? ", atrapalhando o dia a dia" : ""}: não subir o degrau agora; reforçar medidas e reavaliar em 1–2 semanas.`, prioridade: "normal", referencias: ["B6", "B7"] });
  if ((d.reganho_pct_nadir ?? 0) >= LIMIARES.reganho_pct) acoes.push({ codigo: "REGANHO", descricao: `Reganho de ${d.reganho_pct_nadir}% desde o menor peso${d.em_pausa ? " durante a pausa" : ""}: checar adesão, falta do medicamento, alimentação e sono; considerar revisão médica.`, prioridade: "alta", referencias: ["B6", "B8", "ABESO R12"] });
  const exigePeriodica = politica.presencial.modo === "cfm_180d" || (politica.presencial.modo === "hibrido" && !!d.exige_presencial_periodica);
  const diasSemPresencial = d.dias_desde_ultima_presencial ?? d.semanas_tratamento * 7;
  if (exigePeriodica && d.dias_desde_ultima_presencial == null && diasSemPresencial >= politica.presencial.alerta_dias) acoes.push({ codigo: "PRESENCIAL_NUNCA", descricao: `Sem consulta presencial registrada. Padrão ouro e Res. CFM 2.314/2022 (art. 6º, § 2º): presencial com o médico assistente a cada ≤ ${politica.presencial.limite_dias} dias no acompanhamento crônico.`, prioridade: "normal", referencias: ["Res. CFM 2.314/2022", "Política Homie"] });
  else if (exigePeriodica && d.dias_desde_ultima_presencial != null && diasSemPresencial >= politica.presencial.limite_dias) acoes.push({ codigo: "PRESENCIAL_180D", descricao: `${d.dias_desde_ultima_presencial} dias sem consulta presencial (limite ${politica.presencial.limite_dias}, Res. CFM 2.314/2022). Agendar e registrar o desvio enquanto não ocorrer.`, prioridade: "normal", referencias: ["Res. CFM 2.314/2022", "Política Homie"] });
  else if (exigePeriodica && d.dias_desde_ultima_presencial != null && diasSemPresencial >= politica.presencial.alerta_dias) acoes.push({ codigo: "PRESENCIAL_150D", descricao: `${d.dias_desde_ultima_presencial} dias desde a última presencial: agendar antes de ${politica.presencial.limite_dias} dias.`, prioridade: "baixa", referencias: ["Res. CFM 2.314/2022", "Política Homie"] });
  if (d.presencial_indicada_pelo_medico) acoes.push({ codigo: "PRESENCIAL_INDICADA", descricao: "Médico indicou atendimento presencial (Lei 14.510/2022, art. 26-C). Agendar.", prioridade: "normal", referencias: ["Lei 14.510/2022", "B9"] });
  if (perda >= 10) acoes.push({ codigo: "OBESIDADE_CONTROLADA", descricao: "Perda ≥ 10%: obesidade controlada; discutir manutenção (ABESO R12) — manter ou reduzir com regra de resgate.", prioridade: "baixa", referencias: ["ABESO R7", "ABESO R8", "ABESO R12", "B8"] });

  const rota: ResultadoRetorno["rota"] = acoes.some((a) => a.prioridade === "urgente") ? "urgencia"
    : acoes.some((a) => a.prioridade === "alta" && a.codigo.startsWith("EA_")) ? "consulta_sincrona"
    : acoes.some((a) => ["alta", "normal"].includes(a.prioridade)) ? "revisao_assincrona" : "seguimento_automatico";
  return { perda_pct: perda, adesao_pct: adesao, acoes, notificar_vigimed: notificar, rota };
}

// ---------------- Triagem de mensagem livre (determinística, antes do LLM) ----------------
const ALERTAS: [RegExp, string][] = [
  [/\b(me matar|suic[ií]d|tirar (a )?minha vida|n[aã]o quero (mais )?viver|acabar com tudo|quero morrer|vontade de morrer|me (cortar|machucar|ferir)|autoles|n[aã]o aguento mais viver|melhor (eu )?n[aã]o existir)\b/i, "ideacao_suicida"],
  [/\bdor\b(?=.{0,60}(barriga|abd[oô]m|est[oô]mago))(?=.{0,60}(forte|intensa|insuport|horr[ií]vel))|\b(forte|intensa|muita)\s+dor\b.{0,30}(barriga|abd[oô]m|est[oô]mago)/i, "dor_abdominal_intensa"],
  [/\b(vomit|v[oô]mito)\w*\b.{0,40}\b(n[aã]o para|sem parar|o dia todo|v[aá]rias vezes|n[aã]o consigo beber)\b/i, "vomitos_persistentes"],
  [/\b(amarel|icter)/i, "dor_hipocondrio_ictericia"],
  [/\b(perdi a vis[aã]o|vis[aã]o (sumiu|escureceu|turva de repente)|n[aã]o enxergo)\b/i, "perda_visual_subita"],
  [/\b(gr[aá]vida|gestante|teste (de gravidez )?positivo|atraso menstrual)\b/i, "gravidez"],
  [/\b(desmai|falta de ar|dor no peito)\w*/i, "emergencia_geral"],
  [/\b(hipoglicemia|glicose (baixa|caiu))\b/i, "hipoglicemia"],
];

// Sinais de cuidado (sem urgência imediata, mas exigem humano em horas e nunca resposta de IA):
// comportamento alimentar de risco, que o GLP-1 pode mascarar ao reduzir o apetite.
const CUIDADOS: [RegExp, string][] = [
  [/\b(provoc|induz|for[cç])\w*\s+(o\s+)?v[oô]mito|\bvomit\w*\s+de\s+prop[oó]sito|\bp[oô]r\s+(a\s+)?comida\s+pra\s+fora\b/i, "purgacao"],
  [/\b(laxante|diur[eé]tico)s?\b.{0,40}\b(emagrec|perder peso|secar)/i, "laxante_para_emagrecer"],
  [/\b(fico|fiquei|passo|passei)\s+(o\s+dia\s+(todo|inteiro)|\d+\s+dias?|dias?)\s+sem\s+comer\b|\bparei\s+de\s+comer\b|\bn[aã]o\s+(estou|t[oô])\s+comendo\s+nada\b/i, "restricao_grave"],
  [/\b(compuls[aã]o|como\s+escondid|como\s+sem\s+parar|perco\s+o\s+controle\s+(quando|com|da)\s+comida)\b/i, "compulsao"],
  [/\b(nojo|[oó]dio)\s+do\s+meu\s+corpo\b|\bmedo\s+de\s+engordar\b/i, "imagem_corporal"],
  [/\bn[aã]o\s+vejo\s+(mais\s+)?sentido\b|\bsem\s+esperan[cç]a\b|\bnada\s+(mais\s+)?faz\s+sentido\b|\bqueria\s+sumir\b/i, "desesperanca"],
];

export function triarTexto(texto: string): { alerta: boolean; codigos: string[]; cuidado: string[] } {
  const codigos = ALERTAS.filter(([re]) => re.test(texto)).map(([, c]) => c);
  const cuidado = CUIDADOS.filter(([re]) => re.test(texto)).map(([, c]) => c);
  return { alerta: codigos.length > 0, codigos, cuidado };
}
