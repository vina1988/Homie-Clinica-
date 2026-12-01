/**
 * Agentes especializados por pilar (modelo híbrido, Etapa 2).
 * Regras de desenho:
 * - o agente só responde com conteúdo da biblioteca APROVADA (clinica.biblioteca, status aprovado);
 * - sem conteúdo aprovado que responda, ou pergunta fora do escopo → não responde, vai para a equipe;
 * - pedido de plano individual (cardápio, treino periodizado, terapia) → vira encaminhamento sugerido;
 * - a resposta nunca sai direto: passa pela trava (ia_saida.proporSaida) com a categoria do agente.
 */
// deno-lint-ignore-file no-explicit-any
import { gerarJSON, MODELO } from "./llm.ts";
import { faixaPaciente } from "./testes_ia.ts";

type Db = any;
export type Agente = { id: string; nome: string; pilar: string; versao: string; instrucoes: string; categoria_saida: string; status: "ativo" | "piloto" | "desligado" };
export type Conteudo = { id: string; chave: string; versao: number; titulo: string; conteudo: string; tags: string[] };

const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const PARADAS = new Set(["de", "da", "do", "das", "dos", "e", "o", "a", "os", "as", "um", "uma", "que", "com", "pra", "para", "por", "no", "na", "em", "eu", "meu", "minha", "posso", "pode", "como", "qual", "quais", "tem", "ter", "ser", "estou", "esta", "isso", "mais", "muito", "sobre"]);
const palavras = (t: string) => norm(t).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !PARADAS.has(w));

/** Escolhe os conteúdos mais próximos da pergunta (sobreposição de palavras com título e etiquetas). Puro e testável. */
export function escolherConteudos(pergunta: string, lista: Conteudo[], n = 4): Conteudo[] {
  const q = new Set(palavras(pergunta));
  if (!q.size) return [];
  const pontua = (c: Conteudo) => {
    const tags = c.tags.flatMap((t) => palavras(t));
    const tit = palavras(c.titulo), corpo = new Set(palavras(c.conteudo));
    let p = 0;
    for (const w of q) {
      if (tags.some((t) => t.startsWith(w.slice(0, 5)) || w.startsWith(t.slice(0, 5)))) p += 3;
      if (tit.some((t) => t.startsWith(w.slice(0, 5)))) p += 2;
      if (corpo.has(w)) p += 1;
    }
    return p;
  };
  return lista.map((c) => ({ c, p: pontua(c) })).filter((x) => x.p >= 2).sort((a, b) => b.p - a.p).slice(0, n).map((x) => x.c);
}

/**
 * Carrega o agente. Com versão candidata em liberação gradual, o paciente cai na candidata se a faixa
 * estável dele (0–99) for menor que o percentual liberado; senão usa a versão atual.
 */
export async function carregarAgente(s: Db, id: string, pacienteId?: string): Promise<Agente | null> {
  const { data } = await s.from("agentes").select("id, nome, pilar, versao, instrucoes, categoria_saida, status, versao_candidata, instrucoes_candidata, pct_candidata").eq("id", id).maybeSingle();
  if (!data) return null;
  const { versao_candidata, instrucoes_candidata, pct_candidata, ...ag } = data;
  if (pacienteId && versao_candidata && instrucoes_candidata && pct_candidata > 0 && faixaPaciente(pacienteId) < pct_candidata)
    return { ...ag, versao: versao_candidata, instrucoes: instrucoes_candidata };
  return ag;
}

export async function bibliotecaAprovada(s: Db, pilar: string): Promise<Conteudo[]> {
  const { data } = await s.from("biblioteca").select("id, chave, versao, titulo, conteudo, tags").eq("pilar", pilar).eq("status", "aprovado");
  return data ?? [];
}

export type RespostaAgente = { resposta: string; usados: string[]; fora_escopo: boolean; precisa_profissional: boolean; motivo?: string; bruto?: string | null };

/** Pede ao agente uma resposta só com os conteúdos aprovados mais próximos. Sem conteúdo → fora de escopo, sem chamar a IA. */
export async function responderAgente(s: Db, ag: Agente, pergunta: string): Promise<RespostaAgente> {
  const candidatos = escolherConteudos(pergunta, await bibliotecaAprovada(s, ag.pilar));
  if (!candidatos.length) return { resposta: "", usados: [], fora_escopo: true, precisa_profissional: false, motivo: "sem conteúdo aprovado que responda" };
  const base = candidatos.map((c) => `[${c.chave} v${c.versao}] ${c.titulo}: ${c.conteudo}`).join("\n\n");
  const system = `${ag.instrucoes}

Conteúdos aprovados (únicos que você pode usar; cite as chaves usadas):
${base}

Responda SOMENTE JSON: {"resposta": "<texto ao paciente ou vazio>", "usados": ["<chave>"], "fora_escopo": true|false, "precisa_profissional": true|false, "motivo": "<1 frase para a equipe>"}`;
  const { dados, bruto } = await gerarJSON<RespostaAgente>(system, `Mensagem do paciente: ${pergunta.slice(0, 800)}`, 600, MODELO);
  if (!dados) return { resposta: "", usados: [], fora_escopo: true, precisa_profissional: false, motivo: "IA indisponível", bruto };
  // Defesa: só aceita chaves que estavam entre os candidatos
  const validas = new Set(candidatos.map((c) => c.chave));
  const usados = (dados.usados ?? []).filter((k) => validas.has(k));
  const semBase = !usados.length;
  return { resposta: String(dados.resposta ?? "").trim(), usados, fora_escopo: !!dados.fora_escopo || semBase, precisa_profissional: !!dados.precisa_profissional, motivo: dados.motivo ?? (semBase ? "resposta sem conteúdo aprovado citado" : undefined), bruto };
}
