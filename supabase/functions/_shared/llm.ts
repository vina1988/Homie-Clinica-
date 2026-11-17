/**
 * IA de apoio, com escopo fechado (Res. CFM 2.454/2026 e política de IA da Meta para o WhatsApp Business):
 * - IA específica do serviço (jornada clínica), nunca assistente de uso geral;
 * - não diagnostica, não prescreve, não altera dose, não confirma elegibilidade;
 * - sinais de alerta são tratados ANTES, por regra determinística (engine.triarTexto);
 * - toda chamada é registrada em clinica.interacoes_ia.
 * Desligável com LLM_HABILITADO=false: a jornada continua funcionando só com regras.
 */
import type { Item } from "./questionarios.ts";

const KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
export const MODELO = Deno.env.get("LLM_MODELO") ?? "claude-haiku-5-5";
export const LLM_ATIVO = !!KEY && Deno.env.get("LLM_HABILITADO") !== "false";

async function chamar(system: string, user: string, maxTokens = 400): Promise<string | null> {
  if (!LLM_ATIVO) return null;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODELO, max_tokens: maxTokens, temperature: 0, system, messages: [{ role: "user", content: user }] }),
  });
  if (!r.ok) { console.error("LLM erro", await r.text()); return null; }
  const j = await r.json();
  return j.content?.[0]?.text ?? null;
}

function json<T>(s: string | null): T | null {
  if (!s) return null;
  const m = s.match(/\{[\s\S]*\}/); if (!m) return null;
  try { return JSON.parse(m[0]) as T; } catch { return null; }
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

export type Intencao = "duvida_servico" | "duvida_tratamento" | "efeito_colateral" | "logistica_entrega" | "agendar" | "falar_com_humano" | "check_in" | "outro";

const FAQ = `Informações aprovadas pela direção técnica (únicas que você pode usar):
- O serviço é um programa de acompanhamento médico contínuo da obesidade, com equipe médica, nutrição, psicologia e educação física.
- Todo tratamento começa com avaliação médica. Quem decide se há indicação de remédio e qual é sempre o médico, depois da avaliação.
- A primeira avaliação pode ser por questionário revisado por médico ou por vídeo, conforme o caso. O paciente pode pedir atendimento presencial sempre que quiser, e o médico também pode indicá-lo.
- Receitas de GLP-1 têm validade de 90 dias e ficam retidas na farmácia.
- Cancelamento: segue as condições do plano contratado (consultar o suporte).
- Em caso de dor abdominal forte, vômitos que não param, pele amarelada, alteração súbita da visão, desmaio ou pensamentos de se ferir: procurar pronto-socorro ou ligar 192; CVV 188 para apoio emocional.`;

/** Classifica a mensagem e, se for dúvida coberta pelo FAQ, propõe resposta curta. */
export async function classificar(textoPaciente: string, resumoContexto: string) {
  const system = `Você é o assistente de atendimento do programa de cuidado da obesidade da Bolt Med Brasil no WhatsApp.
Você NÃO é médico e NÃO é um assistente de uso geral. Você não dá diagnóstico, não indica, não ajusta nem comenta doses, não diz se a pessoa é elegível a remédio, não fala de preços de medicamento e não recomenda marcas.
${FAQ}
Tarefa: classifique a mensagem e, apenas se for "duvida_servico" respondível pelo FAQ, escreva uma resposta curta (máx. 3 frases), cordial, em português do Brasil, terminando com "Se quiser, posso chamar alguém da equipe."
Qualquer pergunta clínica individual (dose, sintoma, interação, exame) é "duvida_tratamento" e vai para a equipe, sem resposta sua.
Responda SOMENTE JSON: {"intencao": "duvida_servico|duvida_tratamento|efeito_colateral|logistica_entrega|agendar|falar_com_humano|check_in|outro", "resposta": "<texto ou vazio>", "resumo_para_equipe": "<1 frase>"}`;
  const saida = await chamar(system, `Contexto do paciente: ${resumoContexto}\nMensagem: ${textoPaciente}`, 350);
  const j = json<{ intencao: Intencao; resposta: string; resumo_para_equipe: string }>(saida);
  return { ...(j ?? { intencao: "outro" as Intencao, resposta: "", resumo_para_equipe: textoPaciente.slice(0, 200) }), bruto: saida };
}
