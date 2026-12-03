import { RASTREIO_BEM_ESTAR } from "./rastreio.ts";
/**
 * Questionários conversacionais (WhatsApp). Ordem e condições determinísticas;
 * o LLM só ajuda a interpretar respostas livres (ex.: "1,72" ou "uns 98 quilos").
 * Regra regulatória: NÃO há pergunta de preferência de fármaco antes da avaliação médica.
 */

export type TipoItem = "numero" | "sim_nao" | "escolha" | "multipla" | "texto";
export interface Condicao { campo: string; op: "eq" | "gte" | "lte" | "in" | "naovazio" | "umde" | "soma_gte" | "algumde"; valor?: unknown }
export interface Opcao { id: string; titulo: string; valor: unknown; /** Linha menor abaixo do título nas listas do WhatsApp (até 72 caracteres). */ descricao?: string }
export interface Item {
  id: string;
  campo: string;           // caminho em Respostas (ex.: "phq9.0", "comorbidades")
  texto: string;
  tipo: TipoItem;
  opcoes?: Opcao[];
  min?: number; max?: number; unidade?: string;
  condicao?: Condicao[];   // todas precisam ser verdadeiras
  bloco: string;           // referência do protocolo
  opcional?: boolean;
  /** Obrigatória (perguntada a todos, inclusive a quem veio do site), mas aceita "não sei". */
  aceitaNaoSei?: boolean;
  /** Texto com validação própria: nome completo ou data (dd/mm/aaaa). */
  formato?: "nome" | "data" | "cep";
  /** Imagem de orientação enviada junto com a pergunta (a pergunta vira a legenda). */
  imagem?: string;
  intro?: string;          // frase curta antes da pergunta (abre um bloco)
  /** Lista múltipla: rótulo da linha "0" (nenhuma), sempre mostrada primeiro. */
  nenhuma?: string;
  /** Preenche campos do motor a partir da resposta (ex.: lista única de doenças → pancreatite_previa, dm1...). */
  deriva?: (valor: unknown, resp: Record<string, unknown>) => void;
  /** Se todos estes campos já vieram preenchidos (site, landing), o item é pulado. */
  preenche?: string[];
}
export interface Questionario { id: string; versao: number; dominio: "medico" | "nutricional" | "mental" | "fisico"; titulo: string; itens: Item[] }

/** Ilustração de como medir a cintura (arte própria, servida com o console). */
export const IMG_CINTURA = (Deno.env.get("URL_CONSOLE") ?? "https://clinica.healthops.com.br") + "/img/medir-cintura.png";
const SN: Opcao[] = [{ id: "s", titulo: "Sim", valor: true }, { id: "n", titulo: "Não", valor: false }];
const PHQ: Opcao[] = [
  { id: "0", titulo: "Nenhuma vez", valor: 0 }, { id: "1", titulo: "Vários dias", valor: 1 },
  { id: "2", titulo: "Mais da metade dos dias", valor: 2 }, { id: "3", titulo: "Quase todos os dias", valor: 3 },
];
const SARC: Opcao[] = [{ id: "0", titulo: "Nenhuma", valor: 0 }, { id: "1", titulo: "Alguma", valor: 1 }, { id: "2", titulo: "Muita / não consigo", valor: 2 }];
const AUDQ1: Opcao[] = [
  { id: "0", titulo: "Nunca", valor: 0 }, { id: "1", titulo: "1x por mês ou menos", valor: 1 },
  { id: "2", titulo: "2 a 4x por mês", valor: 2 }, { id: "3", titulo: "2 a 3x por semana", valor: 3 }, { id: "4", titulo: "4x ou mais por semana", valor: 4 },
];
const AUDQ2: Opcao[] = [
  { id: "0", titulo: "1 ou 2", valor: 0 }, { id: "1", titulo: "3 ou 4", valor: 1 }, { id: "2", titulo: "5 ou 6", valor: 2 },
  { id: "3", titulo: "7 a 9", valor: 3 }, { id: "4", titulo: "10 ou mais", valor: 4 },
];
const AUDQ3: Opcao[] = [
  { id: "0", titulo: "Nunca", valor: 0 }, { id: "1", titulo: "Menos de 1x por mês", valor: 1 },
  { id: "2", titulo: "Mensalmente", valor: 2 }, { id: "3", titulo: "Semanalmente", valor: 3 }, { id: "4", titulo: "Diariamente", valor: 4 },
];
const phqTxt = [
  "Pouco interesse ou pouco prazer em fazer as coisas",
  "Se sentiu para baixo, deprimido(a) ou sem perspectiva",
  "Dificuldade para pegar no sono, permanecer dormindo ou dormir mais do que de costume",
  "Se sentiu cansado(a) ou com pouca energia",
  "Falta de apetite ou comendo demais",
  "Se sentiu mal consigo mesmo(a), ou achou que é um fracasso",
  "Dificuldade para se concentrar nas coisas",
  "Lentidão para se movimentar ou falar, ou agitação acima do normal",
  "Pensou em se ferir de alguma maneira ou que seria melhor estar morto(a)",
];
const sarcTxt = [
  "Quanta dificuldade você tem para levantar e carregar 5 kg?",
  "Quanta dificuldade você tem para atravessar um cômodo andando?",
  "Quanta dificuldade você tem para levantar de uma cadeira ou cama?",
  "Quanta dificuldade você tem para subir um lance de 10 degraus?",
  "Quantas vezes você caiu no último ano? (Nenhuma = 0; 1 a 3 = Alguma; 4 ou mais = Muita)",
];
const scoffTxt = [
  "Você provoca vômito porque se sente cheio(a) demais?",
  "Você se preocupa por ter perdido o controle sobre o quanto come?",
  "Você perdeu mais de 6 kg em 3 meses recentemente?",
  "Você se acha gordo(a) mesmo quando outras pessoas dizem que você está magro(a)?",
  "Você diria que a comida domina a sua vida?",
];

/** Versão 3 (até 02/12/2026). Mantida para referência e para o teste de equivalência com a v4. */
export const TRIAGEM_INICIAL_V3: Questionario = {
  id: "triagem_inicial", versao: 3, dominio: "medico", titulo: "Avaliação inicial",
  itens: [
    { id: "idade", campo: "idade", texto: "Qual a sua idade?", tipo: "numero", min: 12, max: 110, unidade: "anos", bloco: "B2" },
    { id: "sexo", campo: "sexo", texto: "Qual o seu sexo biológico? (usamos para cálculos clínicos)", tipo: "escolha", opcoes: [{ id: "F", titulo: "Feminino", valor: "F" }, { id: "M", titulo: "Masculino", valor: "M" }], bloco: "B1" },
    { id: "peso", campo: "peso_kg", texto: "Qual o seu peso atual, em kg? Se puder, pese-se agora, de manhã e sem roupa pesada.", tipo: "numero", min: 35, max: 350, unidade: "kg", bloco: "B1" },
    { id: "altura", campo: "altura_cm", texto: "Qual a sua altura, em centímetros? (ex.: 168)", tipo: "numero", min: 120, max: 230, unidade: "cm", bloco: "B1" },
    { id: "cintura", campo: "cintura_cm", texto: "Qual a sua circunferência abdominal em cm? Meça com fita na altura do umbigo, sem apertar. Se não tiver fita, responda \"não sei\".", tipo: "numero", min: 50, max: 250, unidade: "cm", bloco: "B1", opcional: true },
    { id: "peso_max_f", campo: "peso_max_vida_kg", texto: "Qual foi o maior peso que você já teve na vida (fora de gestação)?", tipo: "numero", min: 35, max: 400, unidade: "kg", condicao: [{ campo: "sexo", op: "eq", valor: "F" }], bloco: "ABESO R8", opcional: true },
    { id: "peso_max_m", campo: "peso_max_vida_kg", texto: "Qual foi o maior peso que você já teve na vida?", tipo: "numero", min: 35, max: 400, unidade: "kg", condicao: [{ campo: "sexo", op: "eq", valor: "M" }], bloco: "ABESO R8", opcional: true },
    { id: "pa", campo: "pa_autorrelato", texto: "Sua pressão foi medida nos últimos 3 meses? Se sim, qual foi o valor? (ex.: 13 por 8). Se não mediu, responda \"não medi\".", tipo: "texto", bloco: "ABESO (orientação 4)", opcional: true },
    // Bloqueios
    { id: "gestante", intro: "Agora algumas perguntas de segurança.", campo: "gestante", texto: "Você está grávida ou pode estar grávida?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "sexo", op: "eq", valor: "F" }, { campo: "idade", op: "lte", valor: 55 }], bloco: "OMS C5" },
    { id: "lactante", campo: "lactante", texto: "Você está amamentando?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "sexo", op: "eq", valor: "F" }, { campo: "idade", op: "lte", valor: 55 }], bloco: "OMS C5" },
    { id: "planeja", campo: "planeja_gravidez", texto: "Você planeja engravidar nos próximos 6 meses?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "sexo", op: "eq", valor: "F" }, { campo: "idade", op: "lte", valor: 55 }], bloco: "OMS C5" },
    { id: "aco", campo: "usa_anticoncepcional_oral", texto: "Você usa anticoncepcional em comprimido?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "sexo", op: "eq", valor: "F" }, { campo: "idade", op: "lte", valor: 55 }], bloco: "B2" },
    { id: "cmt", campo: "ca_medular_tireoide_ou_nem2", texto: "Você ou alguém da sua família já teve câncer medular de tireoide ou a síndrome NEM tipo 2?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "alergia", campo: "hipersensibilidade_glp1", texto: "Você já teve alergia a semaglutida, tirzepatida ou liraglutida?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    // Comorbidades
    { id: "comorb", campo: "comorbidades", texto: "Algum médico já disse que você tem alguma destas condições? Marque todas (responda com os números separados por vírgula, ou 0 para nenhuma).", tipo: "multipla", opcoes: [
      { id: "1", titulo: "Diabetes tipo 2", valor: "dm2" }, { id: "2", titulo: "Pré-diabetes", valor: "pre_diabetes" },
      { id: "3", titulo: "Pressão alta", valor: "has" }, { id: "4", titulo: "Colesterol/triglicérides alto", valor: "dislipidemia" },
      { id: "5", titulo: "Infarto, AVC ou stent", valor: "dcv" }, { id: "6", titulo: "Insuficiência cardíaca", valor: "ic" },
      { id: "7", titulo: "Gordura no fígado", valor: "mash" }, { id: "8", titulo: "Apneia do sono", valor: "aos" },
      { id: "9", titulo: "Artrose no joelho", valor: "oa_joelho" }, { id: "10", titulo: "Doença nos rins", valor: "drc" },
      { id: "11", titulo: "Ovários policísticos", valor: "sop" }, { id: "12", titulo: "Refluxo", valor: "drge" },
      { id: "13", titulo: "Testosterona baixa", valor: "hipogonadismo" }, { id: "14", titulo: "Hipotireoidismo", valor: "hipotireoidismo" },
    ], bloco: "B1; ABESO R24" },
    // Fora do fluxo
    { id: "dm1", campo: "dm1", texto: "Você tem diabetes tipo 1?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "insulina", campo: "usa_insulina_ou_sulfonilureia", texto: "Você usa insulina ou remédios como glibenclamida, glimepirida ou gliclazida?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "assist_dm", campo: "tem_medico_assistente_diabetes", texto: "Você tem um médico que acompanha seu diabetes atualmente?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "usa_insulina_ou_sulfonilureia", op: "eq", valor: true }], bloco: "B2" },
    { id: "retino", campo: "retinopatia_diabetica", texto: "Você tem retinopatia diabética (lesão no fundo de olho pelo diabetes)?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "comorbidades", op: "in", valor: "dm2" }], bloco: "B2" },
    { id: "pancreat", campo: "pancreatite_previa", texto: "Você já teve pancreatite?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "biliar", campo: "colelitiase_sintomatica", texto: "Você tem pedra na vesícula com crises de dor (sem ter operado)?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "gastro", campo: "gastroparesia", texto: "Você tem gastroparesia ou alguma doença grave do estômago/intestino?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "bari", campo: "bariatrica_ha_meses", texto: "Se você fez cirurgia bariátrica, há quantos meses? Se nunca fez, responda 0 e eu sigo.", tipo: "numero", min: 0, max: 600, unidade: "meses", bloco: "B2" },
    { id: "renal", campo: "drc_avancada", texto: "Você faz diálise ou tem insuficiência renal avançada?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "figado", campo: "hepatopatia_grave", texto: "Você tem cirrose ou doença grave no fígado?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "glp_uso", campo: "glp1.uso", texto: "Você usa hoje, ou usou nos últimos 3 meses, alguma caneta ou comprimido para emagrecer ou diabetes (Wegovy, Ozempic, Mounjaro, Saxenda, Rybelsus, manipulado etc.)?", tipo: "escolha", opcoes: [
      { id: "atual", titulo: "Uso hoje", valor: "atual" }, { id: "recente", titulo: "Parei há < 3 meses", valor: "recente" }, { id: "nao", titulo: "Não uso", valor: "nao" },
    ], bloco: "ABESO R11" },
    { id: "glp_produto", campo: "glp1.produto", texto: "Qual?", tipo: "escolha", opcoes: [
      { id: "wegovy", titulo: "Wegovy (caneta)", valor: "wegovy" }, { id: "ozempic", titulo: "Ozempic", valor: "ozempic" }, { id: "mounjaro", titulo: "Mounjaro", valor: "mounjaro" },
      { id: "saxenda", titulo: "Saxenda", valor: "saxenda" }, { id: "lira", titulo: "Victoza ou liraglutida", valor: "liraglutida" }, { id: "oral", titulo: "Wegovy oral ou Rybelsus", valor: "semaglutida_oral" },
      { id: "similar", titulo: "Ozivy, Semavy ou similar", valor: "semaglutida_similar" }, { id: "manip", titulo: "Manipulado ou sem marca", valor: "manipulado" },
      { id: "outra", titulo: "Outra", valor: "outra" }, { id: "nsei", titulo: "Não sei", valor: "nao_sei" },
    ], condicao: [{ campo: "glp1.uso", op: "umde", valor: ["atual", "recente"] }], bloco: "ABESO R32; catálogo Anvisa" },
    { id: "glp_dose", campo: "glp1.dose_mg", texto: "Qual a dose, em mg? (ex.: 0,25 · 1 · 2,4 · 5). Se não souber, responda \"não sei\".", tipo: "numero", min: 0, max: 50, unidade: "mg", condicao: [{ campo: "glp1.uso", op: "umde", valor: ["atual", "recente"] }], bloco: "Bula do produto", opcional: true },
    { id: "glp_tempo", campo: "glp1.tempo_na_dose", texto: "Há quanto tempo está nessa dose?", tipo: "escolha", opcoes: [
      { id: "lt4", titulo: "Menos de 4 semanas", valor: "lt4" }, { id: "4a8", titulo: "4 a 8 semanas", valor: "4a8" }, { id: "gt8", titulo: "Mais de 8 semanas", valor: "gt8" },
    ], condicao: [{ campo: "glp1.uso", op: "umde", valor: ["atual", "recente"] }], bloco: "Bula (titulação)" },
    { id: "glp_ultima", campo: "glp1.ultima_aplicacao", texto: "Quando foi a última aplicação (ou o último comprimido)?", tipo: "escolha", opcoes: [
      { id: "lt1", titulo: "Menos de 1 semana", valor: "lt1" }, { id: "1a2", titulo: "1 a 2 semanas", valor: "1a2" }, { id: "2a4", titulo: "2 a 4 semanas", valor: "2a4" }, { id: "gt4", titulo: "Mais de 4 semanas", valor: "gt4" },
    ], condicao: [{ campo: "glp1.uso", op: "umde", valor: ["atual", "recente"] }], bloco: "Bula (dose esquecida)" },
    { id: "glp_tol", campo: "glp1.tolerancia", texto: "Como tem sido a tolerância?", tipo: "escolha", opcoes: [
      { id: "bem", titulo: "Bem", valor: "bem" }, { id: "gi", titulo: "Enjoo ou intestino", valor: "gi" }, { id: "parei", titulo: "Parei por efeito", valor: "parou_por_efeito" },
    ], condicao: [{ campo: "glp1.uso", op: "umde", valor: ["atual", "recente"] }], bloco: "Bula" },
    { id: "glp_receita", campo: "glp1.receitada", texto: "Foi receitada por médico?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "glp1.uso", op: "umde", valor: ["atual", "recente"] }], bloco: "OMS C4" },
    { id: "peso_antes", campo: "peso_antes_glp1_kg", texto: "Quanto você pesava antes de começar? Se não lembrar, responda \"não sei\".", tipo: "numero", min: 35, max: 400, unidade: "kg", condicao: [{ campo: "glp1.uso", op: "umde", valor: ["atual", "recente"] }], bloco: "ABESO R4; bula", opcional: true },
    { id: "meds_peso", campo: "meds_ganho_peso", texto: "Você usa algum destes remédios? Responda os números separados por vírgula, ou 0 para nenhum.", tipo: "multipla", opcoes: [
      { id: "1", titulo: "Para psicose ou bipolaridade", valor: "antipsicotico_estabilizador" }, { id: "2", titulo: "Corticoide por mais de 1 mês", valor: "corticoide_cronico" },
      { id: "3", titulo: "Antidepressivo", valor: "antidepressivo" }, { id: "4", titulo: "Para epilepsia", valor: "anticonvulsivante" },
    ], bloco: "ABESO (avaliação inicial)" },
    { id: "janela", campo: "usa_med_janela_estreita", texto: "Você usa varfarina (Marevan) ou levotiroxina (Puran, Synthroid)?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "psiq", campo: "psiquiatrico_instavel", texto: "Você foi internado(a) ou mudou de medicação psiquiátrica nos últimos 6 meses?", tipo: "sim_nao", opcoes: SN, bloco: "B3" },
    { id: "ta", campo: "transtorno_alimentar_ativo", texto: "Você está em tratamento para anorexia, bulimia ou compulsão alimentar?", tipo: "sim_nao", opcoes: SN, bloco: "B3" },
    { id: "tentativas", campo: "tentativas_previas", texto: "O que você já tentou para emagrecer? Responda os números separados por vírgula, ou 0 se nunca tentou.", tipo: "multipla", opcoes: [
      { id: "1", titulo: "Dieta com nutricionista", valor: "nutricionista" }, { id: "2", titulo: "Dieta por conta própria", valor: "dieta_propria" },
      { id: "3", titulo: "Remédio para emagrecer", valor: "remedio" }, { id: "4", titulo: "Caneta", valor: "caneta" }, { id: "5", titulo: "Cirurgia bariátrica", valor: "bariatrica" },
    ], bloco: "ABESO R8, R12" },
    { id: "reganho", campo: "reganho_previo", texto: "Depois de emagrecer, você voltou a ganhar peso?", tipo: "escolha", opcoes: [
      { id: "tudo", titulo: "Sim, quase tudo", valor: "quase_tudo" }, { id: "parte", titulo: "Sim, uma parte", valor: "parte" }, { id: "nao", titulo: "Não", valor: "nao" },
    ], condicao: [{ campo: "tentativas_previas", op: "naovazio" }], bloco: "ABESO R12" },
    { id: "gi_previo", campo: "gi_previo", texto: "Mesmo sem remédio, você costuma ter algum destes? Responda os números, ou 0 para nenhum.", tipo: "multipla", opcoes: [
      { id: "1", titulo: "Enjoo", valor: "nausea" }, { id: "2", titulo: "Refluxo ou azia", valor: "refluxo" }, { id: "3", titulo: "Intestino preso", valor: "constipacao" },
    ], bloco: "Bula (efeitos gastrointestinais)" },
    // Humor: PHQ-2 + item 9 sempre; itens 3 a 8 só se PHQ-2 ≥ 3 (Kroenke 2003). O item 9 nunca é cortado (segurança).
    { id: "phq9_1", campo: "phq9.0", intro: "Agora 3 perguntas rápidas sobre como você tem se sentido nas últimas 2 semanas.", texto: `Com que frequência você teve: ${phqTxt[0].toLowerCase()}?`, tipo: "escolha", opcoes: PHQ, bloco: "B3" },
    { id: "phq9_2", campo: "phq9.1", texto: `E com que frequência: ${phqTxt[1].toLowerCase()}?`, tipo: "escolha", opcoes: PHQ, bloco: "B3" },
    { id: "phq9_9", campo: "phq9.8", texto: `E com que frequência: ${phqTxt[8].toLowerCase()}?`, tipo: "escolha", opcoes: PHQ, bloco: "B3" },
    ...phqTxt.slice(2, 8).map((t, k): Item => ({ id: `phq9_${k + 3}`, campo: `phq9.${k + 2}`, intro: k === 0 ? "Obrigado. Mais algumas perguntas sobre o mesmo período." : undefined,
      texto: `Nas últimas 2 semanas, com que frequência: ${t.toLowerCase()}?`, tipo: "escolha", opcoes: PHQ,
      condicao: [{ campo: "phq9", op: "soma_gte", valor: { indices: [0, 1], min: 3 } }], bloco: "B3" })),
    // SCOFF
    ...scoffTxt.map((t, i): Item => ({ id: `scoff_${i + 1}`, campo: `scoff.${i}`, intro: i === 0 ? "Sobre alimentação, responda sim ou não:" : undefined, texto: t, tipo: "sim_nao", opcoes: SN, bloco: "B3" })),
    // AUDIT-C
    { id: "audit_1", campo: "auditc.0", texto: "Com que frequência você toma bebidas alcoólicas?", tipo: "escolha", opcoes: AUDQ1, bloco: "B3" },
    { id: "audit_2", campo: "auditc.1", texto: "Nos dias em que bebe, quantas doses toma? (1 dose = 1 lata de cerveja, 1 taça de vinho ou 1 dose de destilado)", tipo: "escolha", opcoes: AUDQ2, condicao: [{ campo: "auditc.0", op: "gte", valor: 1 }], bloco: "B3" },
    { id: "audit_3", campo: "auditc.2", texto: "Com que frequência você toma 6 ou mais doses numa mesma ocasião?", tipo: "escolha", opcoes: AUDQ3, condicao: [{ campo: "auditc.0", op: "gte", valor: 1 }], bloco: "B3" },
    // SARC-F (≥ 60 anos; ABESO R28)
    ...sarcTxt.map((t, i): Item => ({ id: `sarcf_${i + 1}`, campo: `sarcf.${i}`, texto: t, tipo: "escolha", opcoes: SARC, condicao: [{ campo: "idade", op: "gte", valor: 60 }], bloco: "ABESO R28" })),
    // STOP-Bang (parcial autoinformado; P de pressão e B, A, N, G calculados quando possível)
    { id: "sb_ronco", campo: "stopbang.0", texto: "Você ronca alto (a ponto de ser ouvido de outro cômodo)?", tipo: "sim_nao", opcoes: SN, bloco: "B1" },
    { id: "sb_cansaco", campo: "stopbang.1", texto: "Você se sente cansado(a) ou sonolento(a) durante o dia com frequência?", tipo: "sim_nao", opcoes: SN, bloco: "B1" },
    { id: "sb_apneia", campo: "stopbang.2", texto: "Alguém já viu você parar de respirar enquanto dorme?", tipo: "sim_nao", opcoes: SN, bloco: "B1" },
    // Estilo de vida (OMS C3) — também alimenta o plano nutricional e físico
    { id: "tabaco", campo: "tabagismo", texto: "Você fuma (cigarro, cigarro eletrônico/vape ou outro)?", tipo: "escolha", opcoes: [
      { id: "nunca", titulo: "Nunca fumei", valor: "nunca" }, { id: "ex", titulo: "Já fumei, parei", valor: "ex" }, { id: "atual", titulo: "Fumo atualmente", valor: "atual" },
    ], bloco: "B2" },
    { id: "ativ", campo: "estilo.atividade_min_semana", texto: "Quantos minutos por semana, somando tudo, você faz de atividade física (caminhada, academia, esporte)?", tipo: "numero", min: 0, max: 3000, unidade: "min", bloco: "ABESO R3" },
    { id: "resist", campo: "estilo.resistido_vezes_semana", texto: "Quantas vezes por semana você faz musculação ou exercício de força?", tipo: "numero", min: 0, max: 14, bloco: "ABESO R3" },
    // Estágios de mudança (Prochaska e DiClemente, modelo transteórico): adapta o plano ao momento do paciente
    { id: "est_alim", campo: "prochaska.alimentacao", intro: "Agora 2 perguntas sobre o seu momento. Não existe resposta certa.", texto: "Sobre mudar a sua alimentação, qual frase combina mais com você hoje?", tipo: "escolha", opcoes: [
      { id: "pc", titulo: "Não penso nisso agora", valor: "pre_contemplacao" }, { id: "c", titulo: "Talvez em até 6 meses", valor: "contemplacao" },
      { id: "p", titulo: "Começo no próximo mês", valor: "preparacao" }, { id: "a", titulo: "Já mudei há < 6 meses", valor: "acao" }, { id: "m", titulo: "Já mudei há > 6 meses", valor: "manutencao" },
    ], bloco: "Modelo transteórico (Prochaska)" },
    { id: "est_ativ", campo: "prochaska.atividade", texto: "E sobre se movimentar mais (caminhada, treino, esporte)?", tipo: "escolha", opcoes: [
      { id: "pc", titulo: "Não penso nisso agora", valor: "pre_contemplacao" }, { id: "c", titulo: "Talvez em até 6 meses", valor: "contemplacao" },
      { id: "p", titulo: "Começo no próximo mês", valor: "preparacao" }, { id: "a", titulo: "Já mudei há < 6 meses", valor: "acao" }, { id: "m", titulo: "Já mudei há > 6 meses", valor: "manutencao" },
    ], bloco: "Modelo transteórico (Prochaska)" },
    { id: "proteina", campo: "estilo.proteina_refeicoes", texto: "Ontem, em quantas refeições você comeu proteína (ovo, carne, frango, peixe, laticínio, feijão)?", tipo: "escolha", opcoes: [
      { id: "0", titulo: "0 ou 1", valor: 1 }, { id: "2", titulo: "2", valor: 2 }, { id: "3", titulo: "3 ou mais", valor: 3 },
    ], bloco: "ABESO R2, R29" },
    { id: "exames", campo: "exames_recentes", texto: "Você fez exames de sangue nos últimos 6 meses?", tipo: "escolha", opcoes: [
      { id: "envio", titulo: "Sim, envio agora", valor: "envio_agora" }, { id: "depois", titulo: "Sim, não tenho aqui", valor: "tem_sem_acesso" }, { id: "nao", titulo: "Não fiz", valor: "nao" },
    ], bloco: "ABESO (orientação 4); política Homie" },
    { id: "objetivo", campo: "estilo.objetivo", texto: "Em poucas palavras, o que mais te motiva a tratar o peso agora?", tipo: "texto", bloco: "OMS C1", opcional: true },
  ],
};

// ---------- Triagem v4: só o que decide a primeira análise médica, na ordem da anamnese ----------
const tem = (v: unknown, x: string) => Array.isArray(v) && v.includes(x);
const uniq = (a: unknown[]) => [...new Set(a)];
/** Comorbidades que a lista única de doenças controla (as do complemento, como refluxo e artrose, são preservadas). */
const COMORB_LISTA = ["pre_diabetes", "has", "dislipidemia", "dcv", "ic", "mash", "drc", "aos", "sop", "hipotireoidismo"];
const GLP_ATIVO: Condicao[] = [{ campo: "glp1.uso", op: "umde", valor: ["atual", "recente"] }];

export const TRIAGEM_INICIAL: Questionario = {
  id: "triagem_inicial", versao: 6, dominio: "medico", titulo: "Avaliação inicial",
  itens: [
    // 1. Dados básicos (IMC)
    { id: "nome", campo: "nome_completo", intro: "Primeiro, seus dados de identificação.", texto: "Qual o seu *nome completo*? (como no documento)", tipo: "texto", formato: "nome", bloco: "Identificação do paciente" },
    { id: "nascimento", campo: "data_nascimento", texto: "Qual a sua *data de nascimento*? (ex.: 19/12/1990)", tipo: "texto", formato: "data", bloco: "Identificação do paciente",
      deriva: (v, r) => { if (typeof v === "string") r.idade = idadeEm(v); } },
    { id: "cep", campo: "cep", texto: "Qual o *CEP* da sua casa? (usamos para saber sua cidade e se já entregamos na sua região). Se não souber, responda \"não sei\".", tipo: "texto", formato: "cep", aceitaNaoSei: true, bloco: "Identificação do paciente" },
    { id: "sexo", campo: "sexo", intro: "Agora, alguns dados básicos.", texto: "Qual o seu sexo biológico? Usamos só para os cálculos de saúde.", tipo: "escolha", opcoes: [{ id: "F", titulo: "Feminino", valor: "F" }, { id: "M", titulo: "Masculino", valor: "M" }], bloco: "B1" },
    { id: "peso", campo: "peso_kg", texto: "Qual o seu peso hoje, em kg? Se puder, pese-se de manhã, sem roupa pesada.", tipo: "numero", min: 35, max: 350, unidade: "kg", bloco: "B1" },
    { id: "altura", campo: "altura_cm", texto: "E a sua altura, em centímetros? (ex.: 168)", tipo: "numero", min: 120, max: 230, unidade: "cm", bloco: "B1" },
    { id: "peso_max_f", campo: "peso_max_vida_kg", texto: "Qual foi o maior peso que você já teve na vida (fora de gestação)? Se não lembrar, responda \"não sei\".", tipo: "numero", min: 35, max: 400, unidade: "kg", condicao: [{ campo: "sexo", op: "eq", valor: "F" }], bloco: "ABESO R8", aceitaNaoSei: true },
    { id: "peso_max_m", campo: "peso_max_vida_kg", texto: "Qual foi o maior peso que você já teve na vida? Se não lembrar, responda \"não sei\".", tipo: "numero", min: 35, max: 400, unidade: "kg", condicao: [{ campo: "sexo", op: "eq", valor: "M" }], bloco: "ABESO R8", aceitaNaoSei: true },
    { id: "cintura", campo: "cintura_cm", texto: "Agora a medida da sua *cintura*: ela mostra a gordura da barriga, que pesa no risco à saúde. Siga a imagem e responda em centímetros (ex.: 98). Se não tiver como medir agora, responda \"não sei\".", tipo: "numero", min: 50, max: 250, unidade: "cm", imagem: IMG_CINTURA, bloco: "ABESO R2; diretriz ABESO/SBEM 2025 (cintura e cintura/altura)", aceitaNaoSei: true },

    // 2. Gestação: uma pergunta no lugar de três
    { id: "gestacao", campo: "gestacao", intro: "Agora, perguntas de segurança.", texto: "Alguma destas situações vale para você hoje?", tipo: "escolha", opcoes: [
      { id: "nao", titulo: "Nenhuma destas", valor: "nenhuma" }, { id: "gravida", titulo: "Estou grávida", descricao: "ou acho que posso estar", valor: "gravida" },
      { id: "amamenta", titulo: "Estou amamentando", valor: "amamentando" }, { id: "planeja", titulo: "Quero engravidar", descricao: "nos próximos 6 meses", valor: "planeja" },
    ], condicao: [{ campo: "sexo", op: "eq", valor: "F" }, { campo: "idade", op: "lte", valor: 55 }], preenche: ["gestante", "lactante", "planeja_gravidez"], bloco: "OMS C5",
      deriva: (v, r) => { r.gestante = v === "gravida"; r.lactante = v === "amamentando"; r.planeja_gravidez = v === "planeja"; } },

    // 3. Segurança: contraindicações absolutas
    { id: "cmt", campo: "ca_medular_tireoide_ou_nem2", texto: "Você, seus pais, irmãos ou filhos já tiveram um tipo raro de câncer de tireoide chamado *carcinoma medular*, ou a síndrome *NEM tipo 2*? Se nunca ouviu falar, a resposta provavelmente é não.", tipo: "sim_nao", opcoes: SN, bloco: "B2" },
    { id: "alergia", campo: "hipersensibilidade_glp1", texto: "Você já teve alergia a alguma caneta ou remédio para emagrecer ou para diabetes (como Ozempic, Wegovy, Mounjaro ou Saxenda)?", tipo: "sim_nao", opcoes: SN, bloco: "B2" },

    // 4. Doenças: lista única; o aprofundamento vem só para o que foi marcado
    { id: "doencas", campo: "doencas_v4", intro: "Sobre a sua saúde.", texto: "Quais destas situações você tem ou já teve? Considere só o que um médico confirmou. Responda com os números separados por vírgula (ex.: 3, 4).", tipo: "multipla", nenhuma: "Nenhuma destas", opcoes: [
      { id: "1", titulo: "Diabetes", valor: "dm" }, { id: "2", titulo: "Pré-diabetes", valor: "pre_diabetes" },
      { id: "3", titulo: "Pressão alta", valor: "has" }, { id: "4", titulo: "Colesterol ou triglicérides alto", valor: "dislipidemia" },
      { id: "5", titulo: "Infarto, AVC ou stent", valor: "dcv" }, { id: "6", titulo: "Insuficiência cardíaca", valor: "ic" },
      { id: "7", titulo: "Gordura no fígado", valor: "mash" }, { id: "8", titulo: "Cirrose ou outra doença grave no fígado", valor: "hepatopatia_grave" },
      { id: "9", titulo: "Doença nos rins", valor: "drc" }, { id: "10", titulo: "Pancreatite (inflamação no pâncreas)", valor: "pancreatite" },
      { id: "11", titulo: "Pedra na vesícula com crises de dor, sem ter operado", valor: "colelitiase" },
      { id: "12", titulo: "Estômago que esvazia devagar (gastroparesia), com enjoo e vômitos frequentes", valor: "gastroparesia" },
      { id: "13", titulo: "Cirurgia bariátrica", valor: "bariatrica" }, { id: "14", titulo: "Apneia do sono", valor: "aos" },
      { id: "15", titulo: "Ovários policísticos", valor: "sop" }, { id: "16", titulo: "Hipotireoidismo", valor: "hipotireoidismo" },
      { id: "17", titulo: "Outra (vou escrever qual)", valor: "outra" },
    ], preenche: ["comorbidades", "dm1", "pancreatite_previa", "colelitiase_sintomatica", "gastroparesia", "hepatopatia_grave", "drc_avancada", "bariatrica_ha_meses"], bloco: "B1; B2; ABESO R24",
      deriva: (v, r) => {
        const extras = ((r.comorbidades as string[]) ?? []).filter((x) => !COMORB_LISTA.includes(x) && x !== "dm2");
        r.comorbidades = uniq([...extras, ...COMORB_LISTA.filter((x) => tem(v, x))]);
        r.hepatopatia_grave = tem(v, "hepatopatia_grave"); r.pancreatite_previa = tem(v, "pancreatite");
        r.colelitiase_sintomatica = tem(v, "colelitiase"); r.gastroparesia = tem(v, "gastroparesia");
        if (!tem(v, "dm")) { r.dm1 = false; r.retinopatia_diabetica = false; delete r.diabetes_tipo; }
        if (!tem(v, "bariatrica")) r.bariatrica_ha_meses = 0; else if (r.bariatrica_ha_meses === 0) delete r.bariatrica_ha_meses;
        if (!tem(v, "drc")) r.drc_avancada = false;
      } },
    { id: "dm_tipo", campo: "diabetes_tipo", texto: "Que tipo de diabetes?", tipo: "escolha", opcoes: [
      { id: "1", titulo: "Tipo 1", valor: "1" }, { id: "2", titulo: "Tipo 2", valor: "2" }, { id: "ns", titulo: "Não sei", valor: "nao_sei" },
    ], condicao: [{ campo: "doencas_v4", op: "in", valor: "dm" }], bloco: "B2",
      deriva: (v, r) => { r.dm1 = v === "1"; const c = ((r.comorbidades as string[]) ?? []).filter((x) => x !== "dm2"); r.comorbidades = v === "1" ? c : [...c, "dm2"]; } },
    { id: "retino", campo: "retinopatia_diabetica", texto: "Algum médico já disse que o diabetes afetou o fundo do seu olho (retinopatia)?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "comorbidades", op: "in", valor: "dm2" }], bloco: "B2" },
    { id: "bari", campo: "bariatrica_ha_meses", texto: "Há quanto tempo você fez a cirurgia bariátrica?", tipo: "escolha", opcoes: [
      { id: "lt12", titulo: "Menos de 1 ano", valor: 6 }, { id: "12a24", titulo: "De 1 a 2 anos", valor: 18 }, { id: "gt24", titulo: "Mais de 2 anos", valor: 36 },
    ], condicao: [{ campo: "doencas_v4", op: "in", valor: "bariatrica" }], bloco: "B2" },
    { id: "dialise", campo: "drc_avancada", texto: "Você faz diálise, ou o médico disse que os seus rins funcionam bem abaixo do normal?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "doencas_v4", op: "in", valor: "drc" }], bloco: "B2" },
    { id: "doenca_outra", campo: "doencas_outras", texto: "Qual outra doença? Escreva em poucas palavras.", tipo: "texto", condicao: [{ campo: "doencas_v4", op: "in", valor: "outra" }], bloco: "B1", opcional: true },

    // 5. Remédios: porta + lista única
    { id: "usa_remedios", campo: "usa_remedios", intro: "Agora sobre remédios.", texto: "Você toma algum remédio todos os dias ou com frequência? (Vitaminas não precisam entrar.)", tipo: "sim_nao", opcoes: SN,
      preenche: ["usa_insulina_ou_sulfonilureia", "usa_med_janela_estreita", "meds_ganho_peso"], bloco: "B2",
      deriva: (v, r) => { if (v === false) { r.usa_insulina_ou_sulfonilureia = false; r.usa_anticoncepcional_oral = false; r.usa_med_janela_estreita = false; r.meds_ganho_peso = []; r.remedios_v4 = []; if (r.psiquiatrico_instavel === undefined) r.psiquiatrico_instavel = false; } } },
    { id: "remedios", campo: "remedios_v4", texto: "Quais destes você usa? Responda com os números separados por vírgula.", tipo: "multipla", nenhuma: "Nenhum destes", opcoes: [
      { id: "1", titulo: "Insulina", valor: "insulina" }, { id: "2", titulo: "Comprimido para diabetes: glibenclamida, glimepirida ou gliclazida", valor: "sulfonilureia" },
      { id: "3", titulo: "Anticoncepcional em comprimido", valor: "aco" }, { id: "4", titulo: "Hormônio da tireoide (levotiroxina, Puran, Synthroid)", valor: "levotiroxina" },
      { id: "5", titulo: "Varfarina (Marevan)", valor: "varfarina" }, { id: "6", titulo: "Antidepressivo", valor: "antidepressivo" },
      { id: "7", titulo: "Remédio para psicose ou transtorno bipolar", valor: "antipsicotico_estabilizador" }, { id: "8", titulo: "Remédio para epilepsia ou convulsão", valor: "anticonvulsivante" },
      { id: "9", titulo: "Corticoide por mais de 1 mês", valor: "corticoide_cronico" },
    ], condicao: [{ campo: "usa_remedios", op: "eq", valor: true }], preenche: ["usa_insulina_ou_sulfonilureia", "usa_med_janela_estreita", "meds_ganho_peso"], bloco: "B2; ABESO (avaliação inicial)",
      deriva: (v, r) => {
        r.usa_insulina_ou_sulfonilureia = tem(v, "insulina") || tem(v, "sulfonilureia"); r.usa_anticoncepcional_oral = tem(v, "aco");
        r.usa_med_janela_estreita = tem(v, "levotiroxina") || tem(v, "varfarina");
        r.meds_ganho_peso = ["antipsicotico_estabilizador", "corticoide_cronico", "antidepressivo", "anticonvulsivante"].filter((x) => tem(v, x));
        if (!tem(v, "antidepressivo") && !tem(v, "antipsicotico_estabilizador") && r.psiquiatrico_instavel === undefined) r.psiquiatrico_instavel = false;
      } },
    { id: "remedios_lista", campo: "remedios_texto", texto: "Escreva o nome e a dose dos remédios que você usa (ex.: losartana 50 mg, 1 vez ao dia). Ou, se for mais fácil, mande uma *foto* da receita ou das caixas.", tipo: "texto", condicao: [{ campo: "usa_remedios", op: "eq", valor: true }], bloco: "ABESO (avaliação inicial): reconciliação medicamentosa" },
    { id: "assist_dm", campo: "tem_medico_assistente_diabetes", texto: "Algum médico acompanha o seu diabetes hoje?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "usa_insulina_ou_sulfonilureia", op: "eq", valor: true }], bloco: "B2" },
    { id: "psiq", campo: "psiquiatrico_instavel", texto: "Nos últimos 6 meses, você foi internado(a) ou mudou de remédio psiquiátrico?", tipo: "sim_nao", opcoes: SN, condicao: [{ campo: "meds_ganho_peso", op: "algumde", valor: ["antidepressivo", "antipsicotico_estabilizador"] }], bloco: "B3" },

    // 6. Tratamento atual para o peso
    { id: "glp_uso", campo: "glp1.uso", texto: "Você usa hoje, ou usou nos últimos 3 meses, alguma caneta ou comprimido para emagrecer (como Wegovy, Ozempic, Mounjaro, Saxenda, Rybelsus ou manipulado)?", tipo: "escolha", opcoes: [
      { id: "atual", titulo: "Uso hoje", valor: "atual" }, { id: "recente", titulo: "Parei há < 3 meses", valor: "recente" }, { id: "nao", titulo: "Não uso", valor: "nao" },
    ], bloco: "ABESO R11" },
    { id: "glp_produto", campo: "glp1.produto", texto: "Qual produto?", tipo: "escolha", opcoes: [
      { id: "wegovy", titulo: "Wegovy (caneta)", valor: "wegovy" }, { id: "ozempic", titulo: "Ozempic", valor: "ozempic" }, { id: "mounjaro", titulo: "Mounjaro", valor: "mounjaro" },
      { id: "saxenda", titulo: "Saxenda", valor: "saxenda" }, { id: "lira", titulo: "Victoza ou liraglutida", valor: "liraglutida" }, { id: "oral", titulo: "Wegovy oral ou Rybelsus", valor: "semaglutida_oral" },
      { id: "similar", titulo: "Ozivy, Semavy ou similar", valor: "semaglutida_similar" }, { id: "manip", titulo: "Manipulado ou sem marca", valor: "manipulado" },
      { id: "outra", titulo: "Outra", valor: "outra" }, { id: "nsei", titulo: "Não sei", valor: "nao_sei" },
    ], condicao: GLP_ATIVO, bloco: "ABESO R32; catálogo Anvisa" },
    { id: "glp_dose", campo: "glp1.dose_mg", texto: "Qual a dose, em mg? (ex.: 0,25 · 1 · 2,4 · 5). Se não souber, responda \"não sei\".", tipo: "numero", min: 0, max: 50, unidade: "mg", condicao: GLP_ATIVO, bloco: "Bula do produto", opcional: true },
    { id: "glp_tempo", campo: "glp1.tempo_na_dose", texto: "Há quanto tempo está nessa dose?", tipo: "escolha", opcoes: [
      { id: "lt4", titulo: "Menos de 4 semanas", valor: "lt4" }, { id: "4a8", titulo: "4 a 8 semanas", valor: "4a8" }, { id: "gt8", titulo: "Mais de 8 semanas", valor: "gt8" },
    ], condicao: GLP_ATIVO, bloco: "Bula (titulação)" },
    { id: "glp_ultima", campo: "glp1.ultima_aplicacao", texto: "Quando foi a última aplicação (ou o último comprimido)?", tipo: "escolha", opcoes: [
      { id: "lt1", titulo: "Menos de 1 semana", valor: "lt1" }, { id: "1a2", titulo: "1 a 2 semanas", valor: "1a2" }, { id: "2a4", titulo: "2 a 4 semanas", valor: "2a4" }, { id: "gt4", titulo: "Mais de 4 semanas", valor: "gt4" },
    ], condicao: GLP_ATIVO, bloco: "Bula (dose esquecida)" },
    { id: "glp_tol", campo: "glp1.tolerancia", texto: "Como o seu corpo tem reagido?", tipo: "escolha", opcoes: [
      { id: "bem", titulo: "Bem", valor: "bem" }, { id: "gi", titulo: "Enjoo ou intestino", valor: "gi" }, { id: "parei", titulo: "Parei por efeito", valor: "parou_por_efeito" },
    ], condicao: GLP_ATIVO, bloco: "Bula" },
    { id: "glp_receita", campo: "glp1.receitada", texto: "Foi receitado por um médico?", tipo: "sim_nao", opcoes: SN, condicao: GLP_ATIVO, bloco: "OMS C4" },
    { id: "peso_antes", campo: "peso_antes_glp1_kg", texto: "Quanto você pesava antes de começar? Se não lembrar, responda \"não sei\".", tipo: "numero", min: 35, max: 400, unidade: "kg", condicao: GLP_ATIVO, bloco: "ABESO R4; bula", opcional: true },

    // 7. Mente e alimentação. O item 9 do PHQ-9 (autolesão) é sempre perguntado: regra de segurança.
    { id: "phq9_1", campo: "phq9.0", intro: "Agora 3 perguntas sobre como você tem se sentido nas *últimas 2 semanas*.", texto: `Com que frequência você teve: ${phqTxt[0].toLowerCase()}?`, tipo: "escolha", opcoes: PHQ, bloco: "B3" },
    { id: "phq9_2", campo: "phq9.1", texto: `E com que frequência: ${phqTxt[1].toLowerCase()}?`, tipo: "escolha", opcoes: PHQ, bloco: "B3" },
    { id: "phq9_9", campo: "phq9.8", texto: `E com que frequência: ${phqTxt[8].toLowerCase()}?`, tipo: "escolha", opcoes: PHQ, bloco: "B3" },
    ...phqTxt.slice(2, 8).map((tx, k): Item => ({ id: `phq9_${k + 3}`, campo: `phq9.${k + 2}`, intro: k === 0 ? "Obrigado. Mais algumas sobre o mesmo período." : undefined,
      texto: `Nas últimas 2 semanas, com que frequência: ${tx.toLowerCase()}?`, tipo: "escolha", opcoes: PHQ,
      condicao: [{ campo: "phq9", op: "soma_gte", valor: { indices: [0, 1], min: 3 } }], bloco: "B3" })),
    ...scoffTxt.map((tx, i): Item => ({ id: `scoff_${i + 1}`, campo: `scoff.${i}`, intro: i === 0 ? "Sobre a sua relação com a comida, responda sim ou não:" : undefined, texto: tx, tipo: "sim_nao", opcoes: SN, bloco: "B3" })),
    { id: "ta", campo: "transtorno_alimentar_ativo", texto: "Você faz tratamento hoje para anorexia, bulimia ou compulsão alimentar?", tipo: "sim_nao", opcoes: SN, bloco: "B3" },

    // 8. Álcool (AUDIT-C)
    { id: "audit_1", campo: "auditc.0", texto: "Com que frequência você toma bebida alcoólica?", tipo: "escolha", opcoes: AUDQ1, bloco: "B3" },
    { id: "audit_2", campo: "auditc.1", texto: "Nos dias em que bebe, quantas doses toma? (1 dose = 1 lata de cerveja, 1 taça de vinho ou 1 dose de destilado)", tipo: "escolha", opcoes: AUDQ2, condicao: [{ campo: "auditc.0", op: "gte", valor: 1 }], bloco: "B3" },
    { id: "audit_3", campo: "auditc.2", texto: "Com que frequência você toma 6 ou mais doses numa mesma ocasião?", tipo: "escolha", opcoes: AUDQ3, condicao: [{ campo: "auditc.0", op: "gte", valor: 1 }], bloco: "B3" },

    // 9. Exames
    { id: "exames", campo: "exames_recentes", texto: "Sobre exames: você fez exames de sangue nos últimos 6 meses?", tipo: "escolha", opcoes: [
      { id: "envio", titulo: "Sim, envio agora", valor: "envio_agora" }, { id: "depois", titulo: "Sim, não tenho aqui", valor: "tem_sem_acesso" }, { id: "nao", titulo: "Não fiz", valor: "nao" },
    ], bloco: "ABESO (orientação 4); política Homie" },

    // 10. Fechamento: autoavaliação (PNS/IBGE), relato livre (lido pelo médico; sinal de alerta vira urgência) e motivação
    { id: "saude_auto", campo: "saude_autoavaliacao", intro: "Para terminar, 3 perguntas rápidas.", texto: "Em geral, como você avalia a sua saúde?", tipo: "escolha", opcoes: [
      { id: "mb", titulo: "Muito boa", valor: "muito_boa" }, { id: "b", titulo: "Boa", valor: "boa" }, { id: "r", titulo: "Regular", valor: "regular" },
      { id: "ru", titulo: "Ruim", valor: "ruim" }, { id: "mr", titulo: "Muito ruim", valor: "muito_ruim" },
    ], bloco: "Autoavaliação de saúde (PNS/IBGE)" },
    { id: "info_extra", campo: "info_adicional", texto: "Tem mais alguma coisa sobre a sua saúde que o médico deveria saber e que não perguntamos? Se não tiver, responda \"não\".", tipo: "texto", bloco: "Relato livre (revisão médica)" },
    { id: "objetivo", campo: "estilo.objetivo", texto: "Para fechar: em poucas palavras, o que mais te motiva a cuidar do peso agora?", tipo: "texto", bloco: "OMS C1" },
  ],
};

// ---------- Segunda etapa: complemento do perfil (depois que a equipe aceita; nada aqui decide elegibilidade) ----------
export const COMPLEMENTO_PERFIL: Questionario = {
  id: "complemento_perfil", versao: 1, dominio: "medico", titulo: "Complemento do perfil",
  itens: [
    { id: "cintura", campo: "cintura_cm", intro: "Parte 1 de 2: seu histórico.", texto: "Qual a medida da sua barriga, em cm? Passe a fita na altura do umbigo, sem apertar, e solte o ar. Se não tiver fita, responda \"não sei\".", tipo: "numero", min: 50, max: 250, unidade: "cm", bloco: "ABESO R2", opcional: true },
    { id: "peso_max_f", campo: "peso_max_vida_kg", texto: "Qual foi o maior peso que você já teve na vida (fora de gestação)? Se não lembrar, responda \"não sei\".", tipo: "numero", min: 35, max: 400, unidade: "kg", condicao: [{ campo: "sexo", op: "eq", valor: "F" }], bloco: "ABESO R8", opcional: true },
    { id: "peso_max_m", campo: "peso_max_vida_kg", texto: "Qual foi o maior peso que você já teve na vida? Se não lembrar, responda \"não sei\".", tipo: "numero", min: 35, max: 400, unidade: "kg", condicao: [{ campo: "sexo", op: "eq", valor: "M" }], bloco: "ABESO R8", opcional: true },
    { id: "pa", campo: "pa_autorrelato", texto: "Sua pressão foi medida nos últimos 3 meses? Se sim, qual foi o valor (ex.: 13 por 8)? Se não mediu, responda \"não medi\".", tipo: "texto", bloco: "ABESO (orientação 4)", opcional: true },
    { id: "tentativas", campo: "tentativas_previas", texto: "O que você já tentou para emagrecer? Responda com os números separados por vírgula.", tipo: "multipla", nenhuma: "Nunca tentei", opcoes: [
      { id: "1", titulo: "Dieta com nutricionista", valor: "nutricionista" }, { id: "2", titulo: "Dieta por conta própria", valor: "dieta_propria" },
      { id: "3", titulo: "Remédio para emagrecer", valor: "remedio" }, { id: "4", titulo: "Caneta", valor: "caneta" }, { id: "5", titulo: "Cirurgia bariátrica", valor: "bariatrica" },
    ], bloco: "ABESO R8, R12" },
    { id: "reganho", campo: "reganho_previo", texto: "Depois de emagrecer, você voltou a ganhar peso?", tipo: "escolha", opcoes: [
      { id: "tudo", titulo: "Sim, quase tudo", valor: "quase_tudo" }, { id: "parte", titulo: "Sim, uma parte", valor: "parte" }, { id: "nao", titulo: "Não", valor: "nao" },
    ], condicao: [{ campo: "tentativas_previas", op: "naovazio" }], bloco: "ABESO R12" },
    { id: "gi_previo", campo: "gi_previo", texto: "Mesmo sem remédio, você costuma ter algum destes? Responda com os números.", tipo: "multipla", nenhuma: "Nenhum destes", opcoes: [
      { id: "1", titulo: "Enjoo", valor: "nausea" }, { id: "2", titulo: "Refluxo ou azia", valor: "refluxo" }, { id: "3", titulo: "Intestino preso", valor: "constipacao" },
    ], bloco: "Bula (efeitos gastrointestinais)" },
    { id: "comorb_extra", campo: "comorbidades_extra", texto: "Você tem alguma destas condições? Considere só o que um médico confirmou. Responda com os números.", tipo: "multipla", nenhuma: "Nenhuma destas", opcoes: [
      { id: "1", titulo: "Refluxo", valor: "drge" }, { id: "2", titulo: "Artrose no joelho", valor: "oa_joelho" }, { id: "3", titulo: "Testosterona baixa", valor: "hipogonadismo" },
    ], bloco: "ABESO R24", deriva: (v, r) => { r.comorbidades = uniq([...((r.comorbidades as string[]) ?? []).filter((x) => !["drge", "oa_joelho", "hipogonadismo"].includes(x)), ...((v as string[]) ?? [])]); } },
    { id: "tabaco", campo: "tabagismo", texto: "Você fuma (cigarro, vape ou outro)?", tipo: "escolha", opcoes: [
      { id: "nunca", titulo: "Nunca fumei", valor: "nunca" }, { id: "ex", titulo: "Já fumei, parei", valor: "ex" }, { id: "atual", titulo: "Fumo atualmente", valor: "atual" },
    ], bloco: "B2" },
    { id: "sb_ronco", campo: "stopbang.0", intro: "Parte 2 de 2: sono, corpo e rotina.", texto: "Você ronca alto, a ponto de ser ouvido de outro cômodo?", tipo: "sim_nao", opcoes: SN, bloco: "B1" },
    { id: "sb_cansaco", campo: "stopbang.1", texto: "Você se sente cansado(a) ou com sono durante o dia com frequência?", tipo: "sim_nao", opcoes: SN, bloco: "B1" },
    { id: "sb_apneia", campo: "stopbang.2", texto: "Alguém já viu você parar de respirar enquanto dorme?", tipo: "sim_nao", opcoes: SN, bloco: "B1" },
    ...sarcTxt.map((tx, i): Item => ({ id: `sarcf_${i + 1}`, campo: `sarcf.${i}`, texto: tx, tipo: "escolha", opcoes: SARC, condicao: [{ campo: "idade", op: "gte", valor: 60 }], bloco: "ABESO R28" })),
    { id: "ativ", campo: "estilo.atividade_min_semana", texto: "Somando tudo, quantos minutos por semana você faz de atividade física (caminhada, academia, esporte)? Se não faz, responda 0.", tipo: "numero", min: 0, max: 3000, unidade: "min", bloco: "ABESO R3" },
    { id: "resist", campo: "estilo.resistido_vezes_semana", texto: "Quantas vezes por semana você faz musculação ou exercício de força? Se não faz, responda 0.", tipo: "numero", min: 0, max: 14, bloco: "ABESO R3" },
    { id: "proteina", campo: "estilo.proteina_refeicoes", texto: "Ontem, em quantas refeições você comeu proteína (ovo, carne, frango, peixe, laticínio, feijão)?", tipo: "escolha", opcoes: [
      { id: "0", titulo: "0 ou 1", valor: 1 }, { id: "2", titulo: "2", valor: 2 }, { id: "3", titulo: "3 ou mais", valor: 3 },
    ], bloco: "ABESO R2, R29" },
    { id: "est_alim", campo: "prochaska.alimentacao", intro: "Duas perguntas sobre o seu momento. Não existe resposta certa.", texto: "Sobre mudar a sua alimentação, qual frase combina mais com você hoje?", tipo: "escolha", opcoes: [
      { id: "pc", titulo: "Não penso nisso agora", valor: "pre_contemplacao" }, { id: "c", titulo: "Talvez em até 6 meses", valor: "contemplacao" },
      { id: "p", titulo: "Começo no próximo mês", valor: "preparacao" }, { id: "a", titulo: "Já mudei há < 6 meses", valor: "acao" }, { id: "m", titulo: "Já mudei há > 6 meses", valor: "manutencao" },
    ], bloco: "Modelo transteórico (Prochaska)" },
    { id: "est_ativ", campo: "prochaska.atividade", texto: "E sobre se movimentar mais (caminhada, treino, esporte)?", tipo: "escolha", opcoes: [
      { id: "pc", titulo: "Não penso nisso agora", valor: "pre_contemplacao" }, { id: "c", titulo: "Talvez em até 6 meses", valor: "contemplacao" },
      { id: "p", titulo: "Começo no próximo mês", valor: "preparacao" }, { id: "a", titulo: "Já mudei há < 6 meses", valor: "acao" }, { id: "m", titulo: "Já mudei há > 6 meses", valor: "manutencao" },
    ], bloco: "Modelo transteórico (Prochaska)" },
    { id: "objetivo", campo: "estilo.objetivo", texto: "Para fechar: em poucas palavras, o que mais te motiva a cuidar do peso agora?", tipo: "texto", bloco: "OMS C1", opcional: true },
  ],
};

export const SEGUIMENTO_SEMANAL: Questionario = {
  id: "seguimento_semanal", versao: 1, dominio: "medico", titulo: "Check-in semanal",
  itens: [
    { id: "peso", campo: "peso_kg", texto: "Bom dia! Hora do check-in. Qual o seu peso hoje (kg)?", tipo: "numero", min: 35, max: 350, unidade: "kg", bloco: "B6" },
    { id: "dose", campo: "dose_aplicada", texto: "Você aplicou a dose desta semana?", tipo: "sim_nao", opcoes: SN, bloco: "B6" },
    { id: "efeitos", campo: "eventos", texto: "Teve algum destes? Responda com os números (ou 0 para nenhum).", tipo: "multipla", opcoes: [
      { id: "1", titulo: "Náusea leve", valor: "nausea_leve" }, { id: "2", titulo: "Prisão de ventre", valor: "constipacao" },
      { id: "3", titulo: "Diarreia leve", valor: "diarreia_leve" }, { id: "4", titulo: "Vômitos que não param", valor: "vomitos_persistentes" },
      { id: "5", titulo: "Dor forte na barriga", valor: "dor_abdominal_intensa" }, { id: "6", titulo: "Pele/olhos amarelados", valor: "dor_hipocondrio_ictericia" },
      { id: "7", titulo: "Tontura/suor frio (hipoglicemia)", valor: "hipoglicemia" }, { id: "8", titulo: "Alteração súbita da visão", valor: "perda_visual_subita" },
      { id: "9", titulo: "Reação no local da aplicação", valor: "reacao_local" },
    ], bloco: "B7" },
    { id: "intensidade", campo: "intensidade_sintomas", texto: "Quanto esses sintomas atrapalharam a sua semana?", tipo: "escolha", opcoes: [
      { id: "1", titulo: "Pouco", valor: 1 }, { id: "2", titulo: "Atrapalhou o dia", valor: 2 }, { id: "3", titulo: "Impediu a rotina", valor: 3 },
    ], condicao: [{ campo: "eventos", op: "naovazio" }], bloco: "B7" },
    { id: "proteina", campo: "proteina_refeicoes", texto: "Em quantas refeições ontem você comeu uma fonte de proteína (ovo, carne, frango, peixe, laticínio, leguminosa)?", tipo: "numero", min: 0, max: 8, bloco: "ABESO R2" },
    { id: "treino", campo: "treinos_semana", texto: "Quantos treinos de força você fez nesta semana?", tipo: "numero", min: 0, max: 14, bloco: "ABESO R3" },
    { id: "humor", campo: "humor_0_10", texto: "De 0 a 10, como está o seu humor nesta semana?", tipo: "numero", min: 0, max: 10, bloco: "B3" },
  ],
};

export const REAVALIACAO_TRIMESTRAL: Questionario = {
  id: "reavaliacao_trimestral", versao: 1, dominio: "mental", titulo: "Reavaliação trimestral",
  itens: [
    { id: "est_alim", campo: "prochaska.alimentacao", texto: "Hoje, sobre a sua alimentação, qual frase combina mais com você?", tipo: "escolha", opcoes: [
      { id: "pc", titulo: "Não penso nisso agora", valor: "pre_contemplacao" }, { id: "c", titulo: "Talvez em até 6 meses", valor: "contemplacao" },
      { id: "p", titulo: "Começo no próximo mês", valor: "preparacao" }, { id: "a", titulo: "Já mudei há < 6 meses", valor: "acao" }, { id: "m", titulo: "Já mudei há > 6 meses", valor: "manutencao" },
    ], bloco: "Modelo transteórico (Prochaska)" },
    { id: "est_ativ", campo: "prochaska.atividade", texto: "E sobre se movimentar?", tipo: "escolha", opcoes: [
      { id: "pc", titulo: "Não penso nisso agora", valor: "pre_contemplacao" }, { id: "c", titulo: "Talvez em até 6 meses", valor: "contemplacao" },
      { id: "p", titulo: "Começo no próximo mês", valor: "preparacao" }, { id: "a", titulo: "Já mudei há < 6 meses", valor: "acao" }, { id: "m", titulo: "Já mudei há > 6 meses", valor: "manutencao" },
    ], bloco: "Modelo transteórico (Prochaska)" },
    { id: "phq9_1", campo: "phq9.0", texto: `Nas últimas 2 semanas, com que frequência você teve: ${phqTxt[0].toLowerCase()}?`, tipo: "escolha", opcoes: PHQ, bloco: "PHQ-2" },
    { id: "phq9_2", campo: "phq9.1", texto: `E com que frequência: ${phqTxt[1].toLowerCase()}?`, tipo: "escolha", opcoes: PHQ, bloco: "PHQ-2" },
    { id: "satisf", campo: "satisfacao_0_10", texto: "De 0 a 10, o quanto você recomendaria o acompanhamento da equipe a alguém próximo?", tipo: "numero", min: 0, max: 10, bloco: "Satisfação" },
  ],
};

export const QUESTIONARIOS: Record<string, Questionario> = {
  [RASTREIO_BEM_ESTAR.id]: RASTREIO_BEM_ESTAR,
  [REAVALIACAO_TRIMESTRAL.id]: REAVALIACAO_TRIMESTRAL,
  [TRIAGEM_INICIAL.id]: TRIAGEM_INICIAL,
  [COMPLEMENTO_PERFIL.id]: COMPLEMENTO_PERFIL,
  [SEGUIMENTO_SEMANAL.id]: SEGUIMENTO_SEMANAL,
};

// ---------- utilitários de navegação ----------
export function getCampo(obj: Record<string, unknown>, caminho: string): unknown {
  return caminho.split(".").reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), obj);
}
export function setCampo(obj: Record<string, unknown>, caminho: string, valor: unknown) {
  const ks = caminho.split("."); let o = obj as Record<string, unknown>;
  ks.slice(0, -1).forEach((k, i) => {
    if (o[k] == null) o[k] = /^\d+$/.test(ks[i + 1]) ? [] : {};
    o = o[k] as Record<string, unknown>;
  });
  o[ks[ks.length - 1]] = valor;
}
export function condicaoOk(item: Item, resp: Record<string, unknown>): boolean {
  return (item.condicao ?? []).every((c) => {
    const v = getCampo(resp, c.campo);
    if (c.op === "eq") return v === c.valor;
    if (c.op === "gte") return typeof v === "number" && v >= (c.valor as number);
    if (c.op === "lte") return typeof v === "number" && v <= (c.valor as number);
    if (c.op === "in") return Array.isArray(v) && v.includes(c.valor);
    if (c.op === "naovazio") return Array.isArray(v) && v.length > 0;
    if (c.op === "umde") return Array.isArray(c.valor) && (c.valor as unknown[]).includes(v);
    if (c.op === "algumde") return Array.isArray(v) && Array.isArray(c.valor) && (c.valor as unknown[]).some((x) => v.includes(x));
    if (c.op === "soma_gte") {
      const { indices, min } = c.valor as { indices: number[]; min: number };
      if (!Array.isArray(v) || indices.some((i) => typeof v[i] !== "number")) return false;
      return indices.reduce((a, i) => a + (v[i] as number), 0) >= min;
    }
    return true;
  });
}
/** null só conta como resposta em item opcional ("não sei"); em listas (ex.: PHQ-9 em dois tempos) é posição ainda vazia. */
export function respondido(it: Item, resp: Record<string, unknown>): boolean {
  if (it.preenche?.length && it.preenche.every((c) => getCampo(resp, c) !== undefined)) return true;
  const v = getCampo(resp, it.campo);
  return v !== undefined && !(v === null && !it.opcional && !it.aceitaNaoSei);
}
/** Próximo item aplicável e ainda não respondido (respostas vindas do site já contam como respondidas). */
export function proximoItem(q: Questionario, indiceAtual: number, resp: Record<string, unknown>): number {
  for (let i = indiceAtual + 1; i < q.itens.length; i++) {
    const it = q.itens[i];
    if (condicaoOk(it, resp) && !respondido(it, resp)) return i;
  }
  return -1;
}

/** Idade em anos completos a partir de "aaaa-mm-dd". */
export function idadeEm(iso: string, hoje = new Date()): number {
  const [a, m, d] = iso.split("-").map(Number);
  let idade = hoje.getUTCFullYear() - a;
  if (hoje.getUTCMonth() + 1 < m || (hoje.getUTCMonth() + 1 === m && hoje.getUTCDate() < d)) idade--;
  return idade;
}
/** Data de nascimento (dd/mm/aaaa) → "aaaa-mm-dd"; aceita menores (o motor bloqueia com mensagem própria). */
export function lerNascimento(v: string, hoje = new Date()): string | null {
  const m = (v ?? "").trim().match(/^(\d{1,2})[\/\.\- ]?(\d{1,2})[\/\.\- ]?(\d{4})$/);
  if (!m) return null;
  const [dd, mm, aaaa] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(aaaa, mm - 1, dd));
  if (dt.getUTCDate() !== dd || dt.getUTCMonth() !== mm - 1 || dt > hoje) return null;
  const iso = dt.toISOString().slice(0, 10);
  return idadeEm(iso, hoje) > 110 ? null : iso;
}
/** Nome completo: ao menos nome e sobrenome, sem números. */
export function lerNome(v: string): string | null {
  const n = (v ?? "").replace(/\s+/g, " ").trim();
  return n.split(" ").length >= 2 && !/\d/.test(n) && n.length <= 120 ? n : null;
}
/** Relato livre útil (descarta "não", "nada" e equivalentes). */
export function relatoLivre(v: unknown): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t || /^(n[aã]o|nada|nenhuma?|n[aã]o tenho|n[aã]o,? obrigad[oa]|t[aá] tudo certo|nada a declarar|s[oó] isso)[.!]*$/i.test(t)) return null;
  return t;
}
/** Sinal de alerta em texto livre: vira tarefa urgente e mensagem de segurança na hora. */
export const ALERTA_RELATO = /dor (forte )?(no|n[ao]) peito|aperto no peito|falta de ar|sem ar|desmai|sangr|gr[aá]vida|suic|me matar|me ferir|tirar (a )?minha vida|convuls|v[oô]mito.{0,15}sangue|vomitando sem parar/i;

/** Itens obrigatórios que o site não coletou (vão para o complemento no WhatsApp). */
export function itensFaltantes(q: Questionario, resp: Record<string, unknown>): Item[] {
  return q.itens.filter((it) => !it.opcional && condicaoOk(it, resp) && !respondido(it, resp));
}

/** Interpretação determinística; retorna undefined se não entender (aí entra o LLM). */
export function interpretar(item: Item, texto: string): unknown {
  const t = texto.trim().toLowerCase();
  if ((item.opcional || item.aceitaNaoSei) && /^(n[aã]o sei|pular|sei l[aá]|n[aã]o lembro|n[aã]o medi|n[aã]o tenho( fita)?)\.?$/.test(t)) return null;
  if (item.formato === "nome") return lerNome(texto) ?? undefined;
  if (item.formato === "data") return lerNascimento(texto) ?? undefined;
  if (item.formato === "cep") { const d = texto.replace(/\D/g, ""); return d.length === 8 ? d : undefined; }
  if (item.tipo === "texto") return texto.trim().slice(0, 500);
  if (item.tipo === "numero") {
    const m = t.replace(",", ".").match(/-?\d+(\.\d+)?/); if (!m) return undefined;
    let n = parseFloat(m[0]);
    if (item.unidade === "cm" && n < 3) n = Math.round(n * 100); // "1,72" → 172
    if (item.min != null && n < item.min) return undefined;
    if (item.max != null && n > item.max) return undefined;
    return n;
  }
  const ops = item.opcoes ?? [];
  if (item.tipo === "sim_nao") {
    if (/^(s|sim|yes|isso|claro|tenho|uso|sou|estou)\b/.test(t)) return true;
    if (/^(n|n[aã]o|nao|nunca|nenhum|nenhuma)\b/.test(t)) return false;
  }
  if (item.tipo === "multipla") {
    if (/^(0|nenhum|nenhuma|n[aã]o)$/.test(t)) return [];
    const ids = t.split(/[\s,;]+|\se\s/).filter(Boolean);
    const vals = ids.map((id) => ops.find((o) => o.id === id || o.titulo.toLowerCase() === id)?.valor).filter((v) => v !== undefined);
    return vals.length ? vals : undefined;
  }
  const op = ops.find((o) => o.id.toLowerCase() === t || o.titulo.toLowerCase() === t);
  return op ? op.valor : undefined;
}

/** Grava a resposta no campo do item e aplica a derivação para os campos do motor. */
export function registrarResposta(item: Item, resp: Record<string, unknown>, valor: unknown) {
  setCampo(resp, item.campo, valor);
  item.deriva?.(valor, resp);
}
