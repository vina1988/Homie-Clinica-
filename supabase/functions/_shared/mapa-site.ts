/**
 * Mapeamento do questionário do site do parceiro Bolt Med (canal "bolt") → Respostas do motor.
 *
 * Duas formas de entrada: os nomes provisórios (idade, peso, altura…) e o schema real do quiz da Bolt (colunas q_*,
 * recebido em 18/11/2026 a partir da planilha do Google). Ao mudar o quiz, ajuste só este arquivo e rode os testes.
 * Campos do site que não estão aqui ficam guardados em `respostas_questionario.respostas._site_bruto`.
 */
import { setCampo } from "./questionarios.ts";

type Conversor = (v: unknown) => unknown;
const num: Conversor = (v) => (v === "" || v == null ? undefined : Number(String(v).replace(",", ".")));
const bool: Conversor = (v) => (typeof v === "boolean" ? v : /^(sim|s|true|1|yes)$/i.test(String(v)));
const sexo: Conversor = (v) => (/^f/i.test(String(v)) ? "F" : /^m/i.test(String(v)) ? "M" : undefined);

// Listas do quiz chegam como texto JSON ('["none"]') ou array; "none"/"nenhum" = lista vazia.
const lista = (v: unknown): string[] => {
  let l: unknown = v;
  if (typeof v === "string") { try { l = JSON.parse(v); } catch { l = v.split(",").map((x) => x.trim()); } }
  return (Array.isArray(l) ? l : [l]).map((x) => String(x ?? "").trim()).filter((x) => x && !/^(none|nenhum|nenhuma|nao|não|no)$/i.test(x));
};
const vazio = (v: unknown) => v == null || /^\s*(|none|nenhum|nenhuma|nao|não|no|false|-)\s*$/i.test(String(v));
const simNao = (v: unknown) => (vazio(v) ? false : /^(yes|sim|true|1)$/i.test(String(v)) ? true : undefined);

export const MAPA_SITE: Record<string, [campo: string, conv?: Conversor]> = {
  // ---- quiz real da Bolt (q_*) ----
  q_height_cm: ["altura_cm", num],
  q_weight_kg: ["peso_kg", num],
  q_biological_sex: ["sexo", sexo],
  q_diagnosed_conditions: ["comorbidades", lista],
  q_glp1_history: ["usa_outro_glp1_prescrito", (v) => (/^never$|^nunca$/i.test(String(v)) ? false : vazio(v) ? undefined : true)],
  q_glp1_allergy: ["hipersensibilidade_glp1", simNao],
  // ---- nomes provisórios ----
  idade: ["idade", num],
  sexo: ["sexo", sexo],
  peso: ["peso_kg", num],
  altura: ["altura_cm", (v) => { const n = num(v) as number; return n && n < 3 ? Math.round(n * 100) : n; }],
  cintura: ["cintura_cm", num],
  peso_maximo: ["peso_max_vida_kg", num],
  gravida: ["gestante", bool],
  amamentando: ["lactante", bool],
  planeja_gravidez: ["planeja_gravidez", bool],
  comorbidades: ["comorbidades", (v) => (Array.isArray(v) ? v : String(v ?? "").split(",").map((s) => s.trim()).filter(Boolean))],
  diabetes_tipo_1: ["dm1", bool],
  pancreatite: ["pancreatite_previa", bool],
  cancer_tireoide_familiar: ["ca_medular_tireoide_ou_nem2", bool],
  cirurgia_bariatrica_meses: ["bariatrica_ha_meses", num],
  usa_insulina: ["usa_insulina_ou_sulfonilureia", bool],
  usa_glp1: ["usa_outro_glp1_prescrito", bool],
  transtorno_alimentar: ["transtorno_alimentar_ativo", bool],
};

/**
 * Campos que o motor e o médico NÃO podem receber antes da avaliação.
 * A preferência de remédio coletada pelo site (padrão que expôs a Voy à Anvisa) fica isolada para auditoria.
 */
export const CAMPOS_BLOQUEADOS = ["preferencia_medicamento", "medicamento_desejado", "plano_escolhido_medicamento", "offer"];

/** Dados comerciais do parceiro: guardados para auditoria, nunca mostrados ao motor nem ao médico antes da decisão. */
export const CAMPOS_COMERCIAIS = ["purchase_status", "order_reference"];

/** Campos de texto livre ou listas de histórico: qualquer conteúdo diferente de "nenhum" vai para revisão médica. */
export const CAMPOS_REVISAR: Record<string, string> = {
  q_medical_history: "Histórico médico (lista)",
  q_digestive_history: "Histórico digestivo (lista)",
  q_medical_history_details: "Detalhe do histórico médico",
  q_digestive_details: "Detalhe digestivo",
  q_procedure_date: "Data de procedimento ou cirurgia",
  q_attention_medications: "Medicamentos de atenção",
  q_br_alertas: "Alertas do quiz",
  q_br_stop_reasons: "Motivos de parada do quiz",
  q_diabetes_medication: "Usa medicação para diabetes",
  q_allergies: "Alergias",
};
/** Texto livre que cita pâncreas, tireoide, gravidez, bariátrica ou transtorno alimentar: revisão com prioridade alta. */
const PISTAS_GRAVES = /p[aâ]ncrea|tire[oó]ide|carcinoma|nem ?2|gr[aá]vid|gesta|amament|bari[aá]trica|gastroplastia|anorexia|bulimia|compuls/i;

export function mapearSite(payload: Record<string, unknown>) {
  const respostas: Record<string, unknown> = {};
  const bloqueados: Record<string, unknown> = {};
  const comerciais: Record<string, unknown> = {};
  const naoMapeados: Record<string, unknown> = {};
  const revisar: { campo: string; rotulo: string; valor: string; grave: boolean }[] = [];
  for (const [k, v] of Object.entries(payload)) {
    if (CAMPOS_BLOQUEADOS.includes(k)) { bloqueados[k] = v; continue; }
    if (CAMPOS_COMERCIAIS.includes(k)) { comerciais[k] = v; continue; }
    if (CAMPOS_REVISAR[k]) {
      const conteudo = Array.isArray(v) || /^\s*\[/.test(String(v ?? "")) ? lista(v).join(", ") : vazio(v) ? "" : String(v).trim();
      if (conteudo && !(k === "q_diabetes_medication" && simNao(v) === false) && !(k === "q_allergies" && simNao(v) === false)) {
        revisar.push({ campo: k, rotulo: CAMPOS_REVISAR[k], valor: conteudo.slice(0, 300), grave: PISTAS_GRAVES.test(conteudo) });
      }
      naoMapeados[k] = v;
      continue;
    }
    const m = MAPA_SITE[k];
    if (!m) { naoMapeados[k] = v; continue; }
    const valor = m[1] ? m[1](v) : v;
    if (valor !== undefined && !(typeof valor === "number" && Number.isNaN(valor))) setCampo(respostas, m[0], valor);
  }
  // Faixa etária sem idade exata: o motor pergunta a idade no WhatsApp.
  if (payload.q_age_range && respostas.idade === undefined) respostas._faixa_etaria_site = payload.q_age_range;
  // Pista grave em texto livre: a resposta estruturada correspondente fica em aberto, para ser perguntada e decidida pelo médico.
  if (revisar.some((r) => /p[aâ]ncrea/i.test(r.valor))) delete respostas.pancreatite_previa;
  if (payload.q_medication_list && !vazio(payload.q_medication_list)) respostas._medicamentos_em_uso = String(payload.q_medication_list).slice(0, 500);
  return { respostas, bloqueados, comerciais, naoMapeados, revisar };
}
