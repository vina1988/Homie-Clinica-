/**
 * Regras de experiência do canal WhatsApp (sem IA, testáveis).
 * Princípios: o paciente nunca fica no silêncio, nunca recebe a mesma resposta em sequência,
 * sempre sabe em que passo está e quando a equipe responde, e sempre tem uma saída (equipe ou menu).
 */

export const HORA_INICIO = 8, HORA_FIM = 20;

/** "?", "como assim", "não entendi", "travou"... Mensagem curta de quem está perdido. */
export function sinalFrustracao(t: string): boolean {
  const v = (t ?? "").trim().toLowerCase();
  if (!v || v.length > 60) return false;
  return /^(\?+|!+\?*|\?+!+|como assim\??!*|n[aã]o entendi\.?!*|n[aã]o (est[aá] )?funciona(ndo)?\.?!*|travou\??!*|t[aá] travado\??|deu erro\??|erro\??!*|oi\?+|al[oô]+\??|e a[ií]\?+|e agora\?+|cad[eê]\??|ningu[eé]m (me )?responde\??!*|que\?+|h[aã]\?+)$/.test(v);
}

/** Hora em São Paulo (0–23) e dia da semana (0 = domingo). */
function relogioSP(agora: Date) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hourCycle: "h23", weekday: "short" }).formatToParts(agora);
  const hora = Number(p.find((x) => x.type === "hour")?.value ?? 0);
  const dia = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.find((x) => x.type === "weekday")?.value ?? "Mon");
  return { hora, dia };
}

/** Expectativa honesta de quando a equipe responde, conforme o horário de atendimento (8h às 20h). */
export function prazoEquipe(agora = new Date()): string {
  const { hora } = relogioSP(agora);
  if (hora >= HORA_INICIO && hora < HORA_FIM - 1) return "nas próximas 2 horas";
  if (hora >= HORA_FIM - 1 && hora < HORA_FIM) return "ainda hoje ou amanhã cedo, a partir das 8h";
  if (hora < HORA_INICIO) return "hoje a partir das 8h";
  return "amanhã a partir das 8h";
}

/** Rótulos de saída que podem repetir sem incomodar (o paciente pediu de novo). */
const REPETICAO_PERMITIDA = /^(exame recebido|menu|agenda|agendar|meu plano|evolução|status|receita|reforço |ack humano|Combinado!|Por nada!|Obrigado! Vamos começar|Vamos lá, de onde paramos|Recebemos sua avaliação do site)/;

/** A resposta que vamos mandar é igual à última que o robô mandou, há pouco, depois de uma nova mensagem do paciente? */
export function seriaRepeticao(novo: string, ultimaSaida?: { conteudo: string; em: string } | null, agora = new Date()): boolean {
  if (!ultimaSaida || !novo || REPETICAO_PERMITIDA.test(novo)) return false;
  return ultimaSaida.conteudo === novo && +agora - +new Date(ultimaSaida.em) < 30 * 60 * 1000;
}

export type Ajuda = { texto: string; botoes: { id: string; titulo: string }[]; rotulo: string };

/** Mensagem de "onde você está e o que dá para fazer", conforme o passo da conversa. */
export function ajudaContextual(estado: string, ctx: { campo?: string; qid?: string } = {}, agora = new Date()): Ajuda {
  const equipe = { id: "humano", titulo: "Falar com a equipe" };
  const prazo = prazoEquipe(agora);
  if (estado === "questionario") {
    const nome = ctx.qid === "triagem_inicial" ? "sua avaliação inicial" : ctx.qid === "seguimento_semanal" ? "seu check-in" : "um questionário";
    return { rotulo: "ajuda: questionário", botoes: [{ id: "q:repetir", titulo: "Repetir a pergunta" }, { id: "q:pausar", titulo: "Continuar depois" }, equipe],
      texto: `Estamos no meio de ${nome}. Você pode responder a última pergunta, pedir para eu repetir, ou continuar depois (suas respostas ficam salvas). Se preferir, alguém da equipe te ajuda ${prazo}.` };
  }
  if (estado === "consent_canal" || estado === "boas_vindas_site" || estado === "sem_consentimento") {
    return { rotulo: "ajuda: consentimento", botoes: [{ id: "consent:repetir", titulo: "Ver de novo" }, equipe],
      texto: "Antes de começar, preciso da sua autorização para o atendimento por telessaúde, como pede a lei. É só tocar em uma das opções. Se tiver dúvida sobre o termo, alguém da equipe explica." };
  }
  if (estado === "coleta_dados") {
    const CAMPOS: Record<string, string> = { nome: "seu nome completo", cpf: "seu CPF", data_nascimento: "sua data de nascimento", endereco: "o CEP de entrega", endereco_manual: "o endereço de entrega", numero: "o número e o complemento", tabagismo: "se você fuma" };
    return { rotulo: "ajuda: dados", botoes: [{ id: "dados:repetir", titulo: "Repetir a pergunta" }, { id: "dados:parar", titulo: "Continuar depois" }, equipe],
      texto: `Estou pedindo ${CAMPOS[ctx.campo ?? ""] ?? "um dado"} para emitir sua receita. Pode responder, continuar depois (o que você já mandou fica salvo) ou falar com a equipe, que responde ${prazo}.` };
  }
  if (estado === "aguardando_medico" || estado === "aguardando_arquivo") {
    return { rotulo: "ajuda: espera", botoes: [{ id: "status", titulo: "Ver andamento" }, { id: "menu", titulo: "Menu" }, equipe],
      texto: "Sua avaliação está com a equipe médica. Posso te mostrar o andamento, abrir o menu ou chamar alguém da equipe." };
  }
  return { rotulo: "ajuda: geral", botoes: [{ id: "menu", titulo: "Ver opções" }, { id: "status", titulo: "Ver andamento" }, equipe],
    texto: "Desculpe se não fui claro. Posso te mostrar as opções, o andamento do seu acompanhamento, ou chamar alguém da equipe." };
}

/** Reconhecimento no modo humano: no máximo 1 aviso por hora, para o paciente saber que foi lido. */
export function precisaAvisoHumano(ultimaSaidaEm?: string | null, agora = new Date()): boolean {
  return !ultimaSaidaEm || +agora - +new Date(ultimaSaidaEm) > 60 * 60 * 1000;
}

/** No modo humano, menu e andamento continuam automáticos (o paciente não fica preso esperando a equipe). */
export function comandoNoModoHumano(idInterativo: string, texto: string): boolean {
  if (["menu", "status"].includes(idInterativo) || idInterativo.startsWith("m:")) return true;
  return /^\s*(menu|in[ií]cio|op[cç][oõ]es|andamento|ver andamento|status)\s*$/i.test(texto ?? "");
}

/**
 * Aviso automático no modo humano. "primeiro": nada saiu há mais de 1 h. "lembrete": o paciente cobra resposta
 * ("?", "humano", "equipe"...) e já passou 1 min, ou ficou 10 min sem nada; no máximo um lembrete a cada 10 min.
 */
export function avisoModoHumano(ultima: { conteudo: string; em: string } | null, texto: string, agora = new Date()): "primeiro" | "lembrete" | null {
  if (!ultima || precisaAvisoHumano(ultima.em, agora)) return "primeiro";
  const min = (+agora - +new Date(ultima.em)) / 60000;
  const cobra = !texto || /\?|\b(humano|equipe|algu[eé]m|atendente|resposta|respond|demora|cad[eê]|oi+|ol[aá])\b/i.test(texto);
  const ultimoFoiLembrete = String(ultima.conteudo ?? "").startsWith("ack humano: lembrete");
  if (ultimoFoiLembrete && min < 10) return null;
  if (cobra && min >= 1) return "lembrete";
  if (min >= 10) return "lembrete";
  return null;
}

/**
 * Estratificação das mensagens no modo humano: o que vira (ou atualiza) tarefa e o que é descartável.
 * Descartável: confirmação ou agradecimento, cobrança sem conteúdo ("?", "oi", "humano", "alô", "e aí"),
 * só emoji ou pontuação, até 2 letras, comandos do menu. Arquivos já têm tratamento próprio (retorno).
 */
export function mensagemRelevante(texto: string, tipo = "text"): boolean {
  if (tipo !== "text" && tipo !== "interactive") return ["audio", "video"].includes(tipo); // áudio e vídeo: a equipe precisa ouvir
  const t = String(texto ?? "").trim();
  if (!t) return false;
  if (!/[\p{L}\p{N}]/u.test(t)) return false; // só emoji ou pontuação
  if (t.replace(/[^\p{L}\p{N}]/gu, "").length <= 2) return false;
  if (/^(ok(ay|ey)?|t[aá]( bom)?|beleza|blz|certo|combinado|entendi(do)?|obrigad[oa]|obg|valeu|vlw|perfeito|show|top|tudo bem|bom dia|boa tarde|boa noite|fico no (seu )?aguardo|aguardo|no aguardo|oi+|ol[aá]|al[oô]+|e a[ií]|humano|atendente|equipe|algu[eé]m( a[ií])?|tem algu[eé]m( a[ií])?|cad[eê]|menu|andamento|status)[\s!.?,]*$/i.test(t)) return false;
  return true;
}

/** O mesmo texto já saiu para esta conversa há poucos segundos? (duplo clique, reenvio do navegador) */
// deno-lint-ignore no-explicit-any
export async function duplicadoRecente(s: any, conversaId: string, conteudo: string, segundos = 30): Promise<boolean> {
  const { data } = await s.from("mensagens").select("id").eq("conversa_id", conversaId).eq("direcao", "saida").eq("conteudo", conteudo).gte("created_at", new Date(Date.now() - segundos * 1000).toISOString()).limit(1);
  return !!data?.length;
}

/**
 * Rótulo das mensagens geradas por IA no WhatsApp (Res. CFM 2.454/2026: transparência sobre o uso de IA),
 * coerente com a landing. "revisado" quando um profissional validou antes do envio (fila de validação).
 */
export function rotuloIA(texto: string, revisado = false): string {
  return `*Assistente de IA${revisado ? " · revisado pela equipe" : ""}*\n${texto}`;
}
