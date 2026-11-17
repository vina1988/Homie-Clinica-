/**
 * Mapeamento do questionário do site do parceiro Bolt Med (canal "bolt") → Respostas do motor.
 *
 * O schema real do site ainda não foi recebido: os nomes à esquerda são PROVISÓRIOS.
 * Ao receber o payload real, ajuste só este arquivo e rode os testes.
 * Campos do site que não estão aqui ficam guardados em `respostas_questionario.respostas._site_bruto`.
 */
import { setCampo } from "./questionarios.ts";

type Conversor = (v: unknown) => unknown;
const num: Conversor = (v) => (v === "" || v == null ? undefined : Number(String(v).replace(",", ".")));
const bool: Conversor = (v) => (typeof v === "boolean" ? v : /^(sim|s|true|1|yes)$/i.test(String(v)));
const sexo: Conversor = (v) => (/^f/i.test(String(v)) ? "F" : /^m/i.test(String(v)) ? "M" : undefined);

export const MAPA_SITE: Record<string, [campo: string, conv?: Conversor]> = {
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
export const CAMPOS_BLOQUEADOS = ["preferencia_medicamento", "medicamento_desejado", "plano_escolhido_medicamento"];

export function mapearSite(payload: Record<string, unknown>) {
  const respostas: Record<string, unknown> = {};
  const bloqueados: Record<string, unknown> = {};
  const naoMapeados: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (CAMPOS_BLOQUEADOS.includes(k)) { bloqueados[k] = v; continue; }
    const m = MAPA_SITE[k];
    if (!m) { naoMapeados[k] = v; continue; }
    const valor = m[1] ? m[1](v) : v;
    if (valor !== undefined && !(typeof valor === "number" && Number.isNaN(valor))) setCampo(respostas, m[0], valor);
  }
  return { respostas, bloqueados, naoMapeados };
}
