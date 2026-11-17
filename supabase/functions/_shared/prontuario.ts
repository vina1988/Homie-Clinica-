/**
 * Prontuário: arquivos (exames, fotos), histórico de saúde estruturado, exames com conferência humana e
 * verificação do peso pela foto da balança.
 * Guarda: Lei 13.787/2018 (mínimo de 20 anos) — nada aqui apaga registro clínico; arquivos só recebem "excluido_em".
 */
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { lerArquivo, LLM_ATIVO } from "./llm.ts";

// deno-lint-ignore no-explicit-any
type S = SupabaseClient<any, any, any>;
export const BUCKET = "prontuario";
export type TipoArquivo = "exame" | "foto_progresso" | "foto_balanca" | "documento";
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

// ---------- 1. Arquivos ----------
/** Baixa a mídia da Meta (URL temporária, exige token) e devolve os bytes. */
async function baixarDaMeta(mediaId: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const token = Deno.env.get("WA_ACCESS_TOKEN"); if (!token) return null;
  const v = Deno.env.get("WA_GRAPH_VERSION") ?? "v21.0";
  const meta = await fetch(`https://graph.facebook.com/${v}/${mediaId}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).catch(() => null);
  if (!meta?.url) return null;
  const r = await fetch(meta.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  return { bytes: new Uint8Array(await r.arrayBuffer()), mime: meta.mime_type ?? r.headers.get("content-type") ?? "application/octet-stream" };
}

async function sha256(b: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", b as unknown as ArrayBuffer))].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * Guarda a mídia recebida no WhatsApp. No protótipo, o console já sobe o arquivo e envia `_storage_path`.
 * Retorna o registro em clinica.arquivos, ou null se não foi possível salvar (o robô deve dizer isso ao paciente).
 */
// deno-lint-ignore no-explicit-any
export async function salvarMidia(s: S, pacienteId: string, m: any, tipo: TipoArquivo, metadados: Record<string, unknown> = {}) {
  const midia = m.image ?? m.document;
  let path: string | null = m._storage_path ?? null, mime: string = midia?.mime_type ?? m._mime ?? "application/octet-stream", bytes = 0, hash: string | null = null;
  if (!path) {
    const d = midia?.id ? await baixarDaMeta(midia.id) : null;
    if (!d) return null;
    mime = d.mime; bytes = d.bytes.length; hash = await sha256(d.bytes);
    path = `${pacienteId}/${tipo}/${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID()}.${EXT[mime] ?? "bin"}`;
    const { error } = await s.storage.from(BUCKET).upload(path, d.bytes, { contentType: mime, upsert: false });
    if (error) { console.error("storage", error); return null; }
  }
  const { data, error } = await s.from("arquivos").insert({
    paciente_id: pacienteId, tipo, caminho: path, mime, bytes, sha256: hash, origem: m._storage_path ? "console" : "whatsapp",
    wa_media_id: midia?.id ?? null, legenda: midia?.caption ?? null, metadados,
  }).select().single();
  if (error) { console.error("arquivos", error); return null; }
  return data;
}

async function baixarDoStorage(s: S, caminho: string): Promise<{ base64: string; mime: string } | null> {
  const { data } = await s.storage.from(BUCKET).download(caminho);
  if (!data) return null;
  const b = new Uint8Array(await data.arrayBuffer());
  let bin = ""; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return { base64: btoa(bin), mime: data.type || "application/octet-stream" };
}

// ---------- 2. Histórico de saúde a partir da triagem ----------
const COMORB: Record<string, [string, string]> = {
  dm2: ["Diabetes mellitus tipo 2", "E11"], pre_diabetes: ["Pré-diabetes", "R73.0"], has: ["Hipertensão arterial", "I10"], dislipidemia: ["Dislipidemia", "E78.5"],
  dcv: ["Doença cardiovascular aterosclerótica (infarto, AVC ou stent)", "I25.9"], ic: ["Insuficiência cardíaca", "I50.9"], mash: ["Esteatose hepática (DHGM/MASLD)", "K76.0"],
  aos: ["Apneia obstrutiva do sono", "G47.3"], oa_joelho: ["Artrose de joelho", "M17.9"], drc: ["Doença renal crônica", "N18.9"], sop: ["Síndrome dos ovários policísticos", "E28.2"], drge: ["Doença do refluxo gastroesofágico", "K21.9"],
};
export interface ItemHistorico { tipo: "problema" | "medicamento" | "alergia" | "cirurgia" | "antecedente_familiar" | "habito" | "gineco"; descricao: string; codigo?: string; detalhes?: Record<string, unknown> }

// deno-lint-ignore no-explicit-any
export function historicoDaTriagem(r: Record<string, any>): ItemHistorico[] {
  const h: ItemHistorico[] = [];
  for (const c of (r.comorbidades ?? []) as string[]) if (COMORB[c]) h.push({ tipo: "problema", descricao: COMORB[c][0], codigo: COMORB[c][1] });
  if (r.peso_kg && r.altura_cm) { const imc = r.peso_kg / (r.altura_cm / 100) ** 2; h.push({ tipo: "problema", descricao: `Obesidade (IMC ${imc.toFixed(1).replace(".", ",")} na avaliação inicial)`, codigo: imc >= 40 ? "E66.8" : "E66.9", detalhes: { imc: Math.round(imc * 10) / 10 } }); }
  if (r.dm1) h.push({ tipo: "problema", descricao: "Diabetes mellitus tipo 1", codigo: "E10" });
  if (r.retinopatia_diabetica) h.push({ tipo: "problema", descricao: "Retinopatia diabética", codigo: "H36.0" });
  if (r.pancreatite_previa) h.push({ tipo: "problema", descricao: "Pancreatite prévia", codigo: "K85.9" });
  if (r.colelitiase_sintomatica) h.push({ tipo: "problema", descricao: "Colelitíase sintomática", codigo: "K80.2" });
  if (r.gastroparesia) h.push({ tipo: "problema", descricao: "Gastroparesia ou doença gastrointestinal grave", codigo: "K31.8" });
  if (r.drc_avancada) h.push({ tipo: "problema", descricao: "Doença renal crônica avançada / diálise", codigo: "N18.5" });
  if (r.hepatopatia_grave) h.push({ tipo: "problema", descricao: "Hepatopatia grave / cirrose", codigo: "K74.6" });
  if (r.psiquiatrico_instavel) h.push({ tipo: "problema", descricao: "Quadro psiquiátrico com mudança recente (6 meses)" });
  if (r.transtorno_alimentar_ativo) h.push({ tipo: "problema", descricao: "Transtorno alimentar em tratamento", codigo: "F50.9" });
  if (r.bariatrica_ha_meses > 0) h.push({ tipo: "cirurgia", descricao: `Cirurgia bariátrica há ${r.bariatrica_ha_meses} meses`, codigo: "Z98.84" });
  if (r.ca_medular_tireoide_ou_nem2) h.push({ tipo: "antecedente_familiar", descricao: "Carcinoma medular de tireoide ou NEM2 (pessoal ou familiar) — contraindicação a agonistas de GLP-1", codigo: "Z80.8" });
  if (r.hipersensibilidade_glp1) h.push({ tipo: "alergia", descricao: "Hipersensibilidade prévia a agonista de GLP-1/GIP" });
  if (r.usa_insulina_ou_sulfonilureia) h.push({ tipo: "medicamento", descricao: "Insulina ou sulfonilureia (risco de hipoglicemia com GLP-1)" });
  if (r.usa_med_janela_estreita) h.push({ tipo: "medicamento", descricao: "Varfarina ou levotiroxina (monitorar ao iniciar GLP-1)" });
  if (r.usa_anticoncepcional_oral) h.push({ tipo: "medicamento", descricao: "Anticoncepcional oral (absorção pode cair com tirzepatida)" });
  if (r.usa_outro_glp1_prescrito) h.push({ tipo: "medicamento", descricao: "Agonista de GLP-1 prescrito em uso na avaliação" });
  if (r.usa_glp1_sem_prescricao) h.push({ tipo: "medicamento", descricao: "Uso de GLP-1 sem prescrição ou manipulado nos últimos 3 meses" });
  if (r.gestante) h.push({ tipo: "gineco", descricao: "Gestação (ou possibilidade) informada na avaliação" });
  if (r.lactante) h.push({ tipo: "gineco", descricao: "Amamentação informada na avaliação" });
  if (r.planeja_gravidez) h.push({ tipo: "gineco", descricao: "Planeja engravidar nos próximos 6 meses" });
  if (r.tabagismo) h.push({ tipo: "habito", descricao: r.tabagismo === "atual" ? "Tabagismo atual" : r.tabagismo === "ex" ? "Ex-tabagista" : "Nunca fumou", codigo: r.tabagismo === "atual" ? "F17" : r.tabagismo === "ex" ? "Z87.891" : undefined });
  const est = r.estilo ?? {};
  if (est.atividade_min_semana != null) h.push({ tipo: "habito", descricao: `Atividade física: ${est.atividade_min_semana} min/semana; força ${est.resistido_vezes_semana ?? 0}×/semana` });
  if (Array.isArray(r.auditc)) { const sc = r.auditc.reduce((a: number, b: number) => a + (Number(b) || 0), 0); h.push({ tipo: "habito", descricao: `Álcool: AUDIT-C ${sc}${sc >= 4 ? " (uso de risco)" : ""}`, detalhes: { auditc: sc } }); }
  return h;
}

export async function popularHistorico(s: S, pacienteId: string, respostas: Record<string, unknown>) {
  const itens = historicoDaTriagem(respostas);
  if (!itens.length) return 0;
  const { data: ja } = await s.from("historico").select("descricao").eq("paciente_id", pacienteId).eq("fonte", "triagem");
  const novos = itens.filter((i) => !(ja ?? []).some((j) => j.descricao === i.descricao));
  if (novos.length) await s.from("historico").insert(novos.map((i) => ({ paciente_id: pacienteId, ...i, fonte: "triagem", status: "ativo" })));
  return novos.length;
}

// ---------- 3. Exames: catálogo de referência (adulto) e alertas que importam para GLP-1 ----------
export const EXAMES_REF: Record<string, { nome: string; unidade: string; min?: number; max?: number; alerta?: (v: number, sexo?: string) => string | null }> = {
  hba1c: { nome: "Hemoglobina glicada (HbA1c)", unidade: "%", max: 5.6, alerta: (v) => v >= 6.5 ? "HbA1c ≥ 6,5%: compatível com diabetes (confirmar)" : v >= 5.7 ? "HbA1c 5,7–6,4%: pré-diabetes" : null },
  glicemia_jejum: { nome: "Glicemia de jejum", unidade: "mg/dL", min: 70, max: 99, alerta: (v) => v >= 126 ? "Glicemia ≥ 126: compatível com diabetes (confirmar)" : v < 70 ? "Glicemia < 70: hipoglicemia" : null },
  creatinina: { nome: "Creatinina", unidade: "mg/dL", max: 1.2 },
  tfg: { nome: "Taxa de filtração glomerular (TFGe)", unidade: "mL/min/1,73m²", min: 60, alerta: (v) => v < 30 ? "TFGe < 30: cautela (desidratação por vômitos/diarreia pode piorar a função renal)" : v < 60 ? "TFGe < 60: DRC — monitorar" : null },
  alt: { nome: "ALT (TGP)", unidade: "U/L", max: 41, alerta: (v) => v > 120 ? "ALT > 3× o limite: investigar hepatopatia" : null },
  ast: { nome: "AST (TGO)", unidade: "U/L", max: 40 },
  lipase: { nome: "Lipase", unidade: "U/L", max: 60, alerta: (v) => v > 180 ? "Lipase > 3× o limite: suspeita de pancreatite — avaliar já" : null },
  amilase: { nome: "Amilase", unidade: "U/L", max: 100 },
  tsh: { nome: "TSH", unidade: "µUI/mL", min: 0.4, max: 4.5 },
  colesterol_total: { nome: "Colesterol total", unidade: "mg/dL", max: 190 },
  ldl: { nome: "LDL-colesterol", unidade: "mg/dL", max: 130 },
  hdl: { nome: "HDL-colesterol", unidade: "mg/dL", min: 40 },
  triglicerides: { nome: "Triglicerídeos", unidade: "mg/dL", max: 150, alerta: (v) => v >= 500 ? "Triglicerídeos ≥ 500: risco de pancreatite" : null },
  hemoglobina: { nome: "Hemoglobina", unidade: "g/dL", min: 12, max: 17 },
  vitamina_b12: { nome: "Vitamina B12", unidade: "pg/mL", min: 200 },
  ferritina: { nome: "Ferritina", unidade: "ng/mL", min: 15 },
  vitamina_d: { nome: "25-OH vitamina D", unidade: "ng/mL", min: 20 },
  calcitonina: { nome: "Calcitonina", unidade: "pg/mL", alerta: (v) => v > 10 ? "Calcitonina elevada: avaliar tireoide antes de GLP-1" : null },
  beta_hcg: { nome: "Beta-hCG", unidade: "mUI/mL", alerta: (v) => v >= 5 ? "Beta-hCG positivo: gravidez — suspender GLP-1" : null },
};

export function avaliarExame(codigo: string | null, valor: number | null): { fora_faixa: boolean; alerta: string | null } {
  const ref = codigo ? EXAMES_REF[codigo] : null;
  if (!ref || valor == null || Number.isNaN(valor)) return { fora_faixa: false, alerta: null };
  const fora = (ref.min != null && valor < ref.min) || (ref.max != null && valor > ref.max);
  return { fora_faixa: fora, alerta: ref.alerta?.(valor) ?? null };
}

const INSTRUCAO_EXAME = `Você lê um laudo de exame laboratorial (imagem ou PDF) de um paciente brasileiro. Extraia SOMENTE o que está escrito; não invente nem interprete.
Para cada resultado, devolva: "nome" (como no laudo), "codigo" (um destes, se corresponder: ${Object.keys(EXAMES_REF).join(", ")}; senão null), "valor" (número, com ponto decimal; null se não numérico), "unidade", "referencia" (texto da faixa do laudo) e "data_coleta" (AAAA-MM-DD, se houver).
Responda SOMENTE JSON: {"laboratorio": "", "data_coleta": "", "resultados": [{"nome": "", "codigo": null, "valor": 0, "unidade": "", "referencia": "", "data_coleta": ""}], "legivel": true}`;

/** Extrai os valores de um laudo e grava como "pendente de conferência". A equipe confirma antes de valer. */
export async function extrairExames(s: S, arquivo: { id: string; paciente_id: string; caminho: string; mime: string }) {
  if (!LLM_ATIVO) return { extraidos: 0, motivo: "IA desligada: lançar os valores manualmente" };
  const f = await baixarDoStorage(s, arquivo.caminho);
  if (!f) return { extraidos: 0, motivo: "arquivo indisponível" };
  type Saida = { data_coleta?: string; resultados: { nome: string; codigo: string | null; valor: number | null; unidade?: string; referencia?: string; data_coleta?: string }[]; legivel: boolean };
  const r = await lerArquivo<Saida>(f.base64, arquivo.mime === "application/pdf" ? "application/pdf" : f.mime, INSTRUCAO_EXAME, 2500);
  if (!r || !r.legivel || !r.resultados?.length) return { extraidos: 0, motivo: "laudo ilegível ou sem resultados" };
  const linhas = r.resultados.map((x) => {
    const av = avaliarExame(x.codigo, x.valor);
    return { paciente_id: arquivo.paciente_id, exame: x.nome, codigo: x.codigo && EXAMES_REF[x.codigo] ? x.codigo : null, valor: x.valor, unidade: x.unidade ?? null, referencia: x.referencia ?? null,
      data_coleta: x.data_coleta || r.data_coleta || null, arquivo_id: arquivo.id, origem: "ia", status: "pendente_revisao", fora_faixa: av.fora_faixa, alerta: av.alerta };
  });
  await s.from("exames").insert(linhas);
  return { extraidos: linhas.length, alertas: linhas.filter((l) => l.alerta).map((l) => l.alerta) };
}

// ---------- 6. Foto da balança ----------
const INSTRUCAO_BALANCA = `A imagem deveria mostrar o visor de uma balança de banheiro. Leia o número exibido.
Responda SOMENTE JSON: {"e_balanca": true, "peso_kg": 0.0, "confianca": 0.0, "observacao": ""}. Se não for uma balança, se o visor não estiver legível ou a unidade não for kg, use peso_kg null e explique em observacao.`;

/** Lê o visor e compara com o peso informado mais recente (até 3 dias). Divergência > 0,5 kg vira alerta para a equipe. */
export async function verificarBalanca(s: S, arquivo: { id: string; paciente_id: string; caminho: string; mime: string }) {
  const { data: med } = await s.from("medidas").select("id, valor, medido_em").eq("paciente_id", arquivo.paciente_id).eq("tipo", "peso")
    .gte("medido_em", new Date(Date.now() - 3 * 86400000).toISOString()).order("medido_em", { ascending: false }).limit(1).maybeSingle();
  let leitura: { e_balanca: boolean; peso_kg: number | null; confianca: number; observacao?: string } | null = null;
  if (LLM_ATIVO) { const f = await baixarDoStorage(s, arquivo.caminho); if (f) leitura = await lerArquivo(f.base64, f.mime, INSTRUCAO_BALANCA, 300); }
  const lido = leitura?.peso_kg && (leitura.confianca ?? 0) >= 0.7 ? Number(leitura.peso_kg) : null;
  const dif = lido != null && med ? Math.round((Number(med.valor) - lido) * 10) / 10 : null;
  const status = !LLM_ATIVO ? "conferir_manual" : lido == null ? "ilegivel" : !med ? "sem_peso_informado" : Math.abs(dif!) <= 0.5 ? "confere" : "diverge";
  const verif = { arquivo_id: arquivo.id, lido_kg: lido, informado_kg: med ? Number(med.valor) : null, diferenca_kg: dif, status, observacao: leitura?.observacao ?? null, em: new Date().toISOString() };
  if (med) await s.from("medidas").update({ verificacao: verif, fonte: status === "confere" ? "foto_verificada" : "autoinformado" }).eq("id", med.id);
  await s.from("arquivos").update({ metadados: { verificacao: verif } }).eq("id", arquivo.id);
  return verif;
}
