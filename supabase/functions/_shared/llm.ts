/**
 * IA de apoio, com escopo fechado (Res. CFM 2.454/2026 e política de IA da Meta para o WhatsApp Business):
 * - IA específica do serviço (jornada clínica), nunca assistente de uso geral;
 * - não diagnostica, não prescreve, não altera dose, não confirma elegibilidade;
 * - sinais de alerta são tratados ANTES, por regra determinística (engine.triarTexto);
 * - toda chamada é registrada em clinica.interacoes_ia.
 * Desligável com LLM_HABILITADO=false: a jornada continua funcionando só com regras.
 */
import type { Item } from "./questionarios.ts";
import { MARCA } from "./marca.ts";

// deno-lint-ignore no-explicit-any
const env = (k: string): string | undefined => (globalThis as any).Deno?.env.get(k);
const KEY = env("ANTHROPIC_API_KEY") ?? "";
export const MODELO = env("LLM_MODELO") ?? "claude-haiku-5-5";
export const LLM_ATIVO = !!KEY && env("LLM_HABILITADO") !== "false";

/** Pega o primeiro bloco de texto (modelos atuais podem devolver outros blocos antes) e registra quando não há texto. */
// deno-lint-ignore no-explicit-any
function textoDe(j: any): string | null {
  const t = (j?.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n").trim();
  if (!t) console.error("LLM sem texto", j?.stop_reason, JSON.stringify(j?.content ?? j).slice(0, 400));
  return t || null;
}

async function chamar(system: string, user: string, maxTokens = 400): Promise<string | null> {
  if (!LLM_ATIVO) return null;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODELO, max_tokens: Math.max(maxTokens, 1024), system, messages: [{ role: "user", content: user }] }),
  });
  if (!r.ok) { console.error("LLM erro", await r.text()); return null; }
  const j = await r.json();
  return textoDe(j);
}

function json<T>(s: string | null): T | null {
  if (!s) return null;
  const limpo = s.replace(/```(?:json)?/gi, "").trim();
  const ini = limpo.indexOf("{"), fim = limpo.lastIndexOf("}");
  if (ini < 0 || fim <= ini) return null;
  const trecho = limpo.slice(ini, fim + 1);
  try { return JSON.parse(trecho) as T; } catch { /* tenta sem vírgulas sobrando */ }
  try { return JSON.parse(trecho.replace(/,\s*([}\]])/g, "$1")) as T; } catch { return null; }
}

/** Extrai o valor estruturado de uma resposta livre. Retorna {valor} ou null. */
export async function interpretarResposta(item: Item, textoPaciente: string) {
  const system = `Você converte a resposta de um paciente em um valor estruturado para um questionário clínico.
Responda APENAS com JSON: {"valor": <valor ou null>, "confianca": 0..1}.
Tipo do item: ${item.tipo}. ${item.unidade ? `Unidade: ${item.unidade}.` : ""} ${item.min != null ? `Mínimo ${item.min}, máximo ${item.max}.` : ""}
${item.opcoes ? `Opções válidas (use o campo "valor"): ${JSON.stringify(item.opcoes.map((o) => ({ titulo: o.titulo, valor: o.valor })))}. Para múltipla escolha, devolva lista.` : ""}
Se a resposta for ambígua, fora do intervalo ou não responder à pergunta, devolva {"valor": null}. Nunca invente.`;
  const saida = await chamar(system, `Pergunta: ${item.texto}\nResposta do paciente: ${textoPaciente}`, 150);
  const j = json<{ valor: unknown; confianca: number }>(saida);
  return { valor: j && j.confianca >= 0.7 ? j.valor : null, bruto: saida };
}

export type Intencao = "duvida_servico" | "duvida_tratamento" | "duvida_habito" | "efeito_colateral" | "logistica_entrega" | "agendar" | "falar_com_humano" | "check_in" | "outro";
export type Pilar = "alimentacao" | "movimento" | "bem_estar" | "sono";

const FAQ = `Informações aprovadas pela direção técnica (únicas que você pode usar):
- O serviço é um programa de acompanhamento médico contínuo da obesidade, com equipe médica, nutrição, psicologia e educação física.
- Todo tratamento começa com avaliação médica. Quem decide se há indicação de remédio e qual é sempre o médico, depois da avaliação.
- A primeira avaliação pode ser por questionário revisado por médico ou por vídeo, conforme o caso. O paciente pode pedir atendimento presencial sempre que quiser, e o médico também pode indicá-lo.
- Receitas de GLP-1 têm validade de 90 dias e ficam retidas na farmácia.
- Cancelamento: segue as condições do plano contratado (consultar o suporte).
- Em caso de dor abdominal forte, vômitos que não param, pele amarelada, alteração súbita da visão, desmaio ou pensamentos de se ferir: procurar pronto-socorro ou ligar 192; CVV 188 para apoio emocional.`;

/** Classifica a mensagem e, se for dúvida coberta pelo FAQ, propõe resposta curta. */
export async function classificar(textoPaciente: string, resumoContexto: string, faqAprovada = "") {
  const system = `Você é o assistente de atendimento da ${MARCA.nome} (${MARCA.descricao}) no WhatsApp.
Você NÃO é médico e NÃO é um assistente de uso geral. Você não dá diagnóstico, não indica, não ajusta nem comenta doses, não diz se a pessoa é elegível a remédio, não fala de preços de medicamento e não recomenda marcas.
${FAQ}
${faqAprovada ? "FAQ aprovada (pode usar o texto destas respostas):\n" + faqAprovada + "\n" : ""}Tarefa: classifique a mensagem e, apenas se for "duvida_servico" respondível pelo FAQ, escreva uma resposta curta (máx. 3 frases), cordial, em português do Brasil, terminando com "Se quiser, posso chamar alguém da equipe."
Qualquer pergunta clínica individual (dose, sintoma, interação, exame) é "duvida_tratamento" e vai para a equipe, sem resposta sua.
Pergunta sobre hábitos de vida (o que comer, como se hidratar, exercício, sono, ansiedade com comida) sem sintoma nem remédio é "duvida_habito", com o pilar: alimentacao, movimento, bem_estar ou sono. Para "duvida_habito", deixe "resposta" vazio (um assistente especializado responde).
Responda SOMENTE JSON: {"intencao": "duvida_servico|duvida_tratamento|duvida_habito|efeito_colateral|logistica_entrega|agendar|falar_com_humano|check_in|outro", "pilar": "<pilar ou vazio>", "resposta": "<texto ou vazio>", "resumo_para_equipe": "<1 frase>"}`;
  const saida = await chamar(system, `Contexto do paciente: ${resumoContexto}\nMensagem: ${textoPaciente}`, 350);
  const j = json<{ intencao: Intencao; pilar?: Pilar | ""; resposta: string; resumo_para_equipe: string }>(saida);
  return { ...(j ?? { intencao: "outro" as Intencao, pilar: "" as const, resposta: "", resumo_para_equipe: textoPaciente.slice(0, 200) }), bruto: saida };
}

// ---------------- Seguimento: interpretação de respostas e riscos para o médico ----------------
export const MODELO_CLINICO = env("LLM_MODELO_CLINICO") ?? "claude-sonnet-5-5";

export interface AnaliseIA {
  resumo: string;
  sinais_no_texto: { trecho: string; interpretacao: string; nivel: "alerta" | "atencao" | "info" }[];
  riscos_adicionais: string[];
  perguntas_sugeridas: string[];
  concorda_com_motor: boolean;
  observacao_para_medico: string;
  origem: "ia" | "regras";
}

/** Sinais em texto livre detectáveis sem IA (sempre rodam; a IA só acrescenta). */
const PISTAS: [RegExp, string, AnaliseIA["sinais_no_texto"][0]["nivel"]][] = [
  [/\b(esqueci|n[aã]o apliquei|pulei|n[aã]o tomei|atrasei)\b/i, "Possível falha de aplicação", "atencao"],
  [/\b(caro|sem dinheiro|n[aã]o consigo pagar|faltou na farm[aá]cia|n[aã]o achei|sem estoque)\b/i, "Barreira de custo ou acesso ao medicamento", "atencao"],
  [/\b(enjo|n[aá]usea|vomit|azia|refluxo|pris[aã]o de ventre|intestino preso|diarr)/i, "Sintoma gastrointestinal relatado em texto", "atencao"],
  [/\b(triste|desanimad|ansios|sem vontade|chorando|deprimid|compuls)/i, "Possível sofrimento emocional ou compulsão", "atencao"],
  [/\b(tontura|fraqueza|cansa[cç]o extremo|desmai)/i, "Tontura ou fraqueza (hidratação, hipoglicemia, perda rápida)", "atencao"],
  [/\b(cabelo caindo|queda de cabelo)\b/i, "Queda de cabelo (associada a perda rápida e baixa proteína)", "info"],
  [/\b(parar|desistir|cancelar|n[aã]o quero mais)\b/i, "Risco de abandono do tratamento", "atencao"],
  [/\b(gr[aá]vida|atraso menstrual|engravidar)\b/i, "Gravidez ou desejo de engravidar: suspender o GLP-1", "alerta"],
];

export function analisarTextoPorRegras(mensagens: string[]): AnaliseIA["sinais_no_texto"] {
  const out: AnaliseIA["sinais_no_texto"] = [];
  for (const m of mensagens) for (const [re, interp, nivel] of PISTAS) if (re.test(m) && !out.some((o) => o.interpretacao === interp)) out.push({ trecho: m.slice(0, 140), interpretacao: interp, nivel });
  return out;
}

/**
 * A IA lê os dados e as mensagens do paciente e devolve interpretação para o médico.
 * Travas: não muda a conduta do motor, não rebaixa riscos, não escreve para o paciente, não inventa dados.
 */
export async function analisarSeguimento(contexto: Record<string, unknown>, parecer: Record<string, unknown>, mensagens: string[]): Promise<AnaliseIA> {
  const porRegras = analisarTextoPorRegras(mensagens);
  const base: AnaliseIA = {
    resumo: "", sinais_no_texto: porRegras, riscos_adicionais: [], perguntas_sugeridas: [], concorda_com_motor: true,
    observacao_para_medico: LLM_ATIVO ? "" : "IA desligada (sem chave configurada): leitura feita só por regras.", origem: "regras",
  };
  if (!LLM_ATIVO) return base;
  const system = `Você apoia um médico no seguimento de pacientes com obesidade em uso de agonistas de GLP-1/GIP no Brasil (Res. CFM 2.454/2026: a IA é apoio; a decisão é do médico).
Você recebe: dados estruturados do paciente, o parecer de um motor de regras baseado em bula e na diretriz ABESO 2026, e as mensagens recentes do paciente no WhatsApp.
Sua tarefa:
1. Escrever um resumo clínico de 3 a 5 frases, objetivo, em português do Brasil, para o médico ler em 20 segundos.
2. Ler as mensagens e apontar sinais relevantes que o motor não capta (adesão, barreiras, efeitos, sofrimento emocional, risco de abandono, sinais de alerta), citando o trecho.
3. Listar riscos adicionais e de 1 a 3 perguntas que o médico deveria fazer ao paciente.
4. Dizer se concorda com a conduta do motor. Se discordar, explique em observacao_para_medico, citando o dado que motiva.
Regras: não invente dados; não mude nem reescreva a conduta do motor; nunca classifique um risco como menor do que o motor classificou; não escreva mensagens para o paciente; não cite marcas comerciais; se faltar dado, diga que falta.
Responda SOMENTE com JSON: {"resumo": "", "sinais_no_texto": [{"trecho": "", "interpretacao": "", "nivel": "alerta|atencao|info"}], "riscos_adicionais": [""], "perguntas_sugeridas": [""], "concorda_com_motor": true, "observacao_para_medico": ""}`;
  const user = `DADOS DO PACIENTE:\n${JSON.stringify(contexto)}\n\nPARECER DO MOTOR:\n${JSON.stringify(parecer)}\n\nMENSAGENS DO PACIENTE (mais recentes por último):\n${mensagens.map((m) => "- " + m).join("\n") || "(sem mensagens)"}`;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODELO_CLINICO, max_tokens: 2000, system, messages: [{ role: "user", content: user }] }),
  }).catch(() => null);
  if (!r?.ok) { base.observacao_para_medico = "IA indisponível no momento: leitura feita só por regras."; return base; }
  const j = json<Omit<AnaliseIA, "origem">>(textoDe(await r.json()));
  if (!j) { base.observacao_para_medico = "Resposta da IA fora do formato: leitura feita só por regras."; return base; }
  // trava: os sinais por regra nunca somem
  const sinais = [...porRegras, ...(j.sinais_no_texto ?? []).filter((x) => !porRegras.some((p) => p.interpretacao === x.interpretacao))];
  return { ...base, ...j, sinais_no_texto: sinais, origem: "ia" };
}

// ---------------- Leitura de imagens e PDFs (exames, visor da balança) ----------------
/** Lê um arquivo com o modelo de visão. Devolve JSON ou null (IA desligada / falha). Nunca decide conduta. */
export async function lerArquivo<T>(base64: string, mime: string, instrucao: string, maxTokens = 1500): Promise<T | null> {
  if (!LLM_ATIVO) return null;
  const bloco = mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }
    : { type: "image", source: { type: "base64", media_type: mime, data: base64 } };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODELO_CLINICO, max_tokens: Math.max(maxTokens, 1024), messages: [{ role: "user", content: [bloco, { type: "text", text: instrucao }] }] }),
  }).catch(() => null);
  if (!r?.ok) return null;
  return json<T>(textoDe(await r.json()));
}

/** Igual a lerArquivo, mas devolve o motivo da falha (para mostrar à equipe e registrar no log). */
export async function lerArquivoDetalhado<T>(base64: string, mime: string, instrucao: string, maxTokens = 1500): Promise<{ dados: T | null; erro: string | null }> {
  if (!LLM_ATIVO) return { dados: null, erro: "IA desligada" };
  const bloco = mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }
    : { type: "image", source: { type: "base64", media_type: mime, data: base64 } };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODELO_CLINICO, max_tokens: Math.max(maxTokens, 1024), messages: [{ role: "user", content: [bloco, { type: "text", text: instrucao }] }] }),
  }).catch((e) => { console.error("LLM arquivo: sem resposta", e); return null; });
  if (!r) return { dados: null, erro: "serviço de IA indisponível" };
  if (!r.ok) { const corpo = await r.text().catch(() => ""); console.error("LLM arquivo erro", r.status, corpo.slice(0, 400)); return { dados: null, erro: `serviço de IA respondeu ${r.status}${/too large|exceeds|maximum/i.test(corpo) ? " (arquivo grande demais)" : ""}` }; }
  const j = await r.json(); const txt = textoDe(j); const dados = json<T>(txt);
  if (!dados) { console.error("LLM arquivo JSON inválido", j?.stop_reason, String(txt ?? "").slice(0, 300)); return { dados: null, erro: j?.stop_reason === "max_tokens" ? "laudo longo demais para uma leitura (resposta cortada)" : "resposta da IA em formato inválido" }; }
  return { dados, erro: null };
}

/** JSON livre com o modelo clínico (uso: sugestões revisadas por profissional antes de chegar ao paciente). */
export async function gerarJSON<T>(system: string, user: string, maxTokens = 1500, modelo = MODELO_CLINICO): Promise<{ dados: T | null; bruto: string | null }> {
  if (!LLM_ATIVO) return { dados: null, bruto: null };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: modelo, max_tokens: Math.max(maxTokens, 1024), system, messages: [{ role: "user", content: user }] }),
  }).catch(() => null);
  if (!r?.ok) { console.error("LLM erro", r ? await r.text() : "sem resposta"); return { dados: null, bruto: null }; }
  const j = await r.json();
  const t = textoDe(j);
  const dados = json<T>(t);
  if (!dados) console.error("LLM JSON inválido", j?.stop_reason, String(t ?? "").slice(0, 300));
  return { dados, bruto: t };
}
