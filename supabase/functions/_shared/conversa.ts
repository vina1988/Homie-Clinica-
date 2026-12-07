/**
 * Conversa do paciente no WhatsApp (núcleo compartilhado entre o webhook real e o protótipo).
 *
 * Ordem de decisão em cada mensagem recebida:
 *  1. Sinal de alerta (regra determinística) → urgência humana, sempre.
 *  2. Conversa em modo humano → só registra e mantém a tarefa aberta.
 *  3. Menu do app ("menu" a qualquer momento) → módulos.
 *  4. Máquina de estados: site → consentimento do canal → complemento → avaliação → fila → acompanhamento.
 *  5. Texto livre → IA restrita classifica; dúvida clínica vai para a equipe.
 */
import { db, horasDepois } from "./db.ts";
import * as wa from "./whatsapp.ts";
import { emailValido } from "./email.ts";
import { verificarCobertura, mensagemForaCobertura } from "./cobertura.ts";
import { emailConsulta } from "./teleconsulta.ts";
import { classificar, interpretarResposta, LLM_ATIVO, MODELO } from "./llm.ts";
import { proporSaida, avisoEmRevisao } from "./ia_saida.ts";
import { carregarAgente, responderAgente } from "./agentes.ts";
import { avaliarRastreio } from "./rastreio.ts";
import { avaliarRetorno, triarTexto, EVENTOS, SINTOMAS_GI } from "./engine.ts";
import { gerarParecer } from "./parecer.ts";
import { faqsAprovadas, buscarFAQ, faqParaIA, paraCanal } from "./faq.ts";
import { sinalFrustracao, prazoEquipe, seriaRepeticao, ajudaContextual, precisaAvisoHumano, avisoModoHumano, comandoNoModoHumano, mensagemRelevante, rotuloIA } from "./experiencia.ts";
import { vincularConversa, mensagemAvaliacaoRecebida } from "./origem.ts";
import { validarCPF, normalizarNascimento, normalizarCEP, buscarCEP, faltantes } from "./receita.ts";
import { salvarMidia, extrairExames, verificarBalanca, popularHistorico, type TipoArquivo } from "./prontuario.ts";
import { tarefaUnica } from "./tarefas.ts";
import { QUESTIONARIOS, interpretar, proximoItem, setCampo, condicaoOk, getCampo, itensFaltantes, respondido, registrarResposta, ALERTA_RELATO, lerNome, idadeEm } from "./questionarios.ts";
import { registrarAvaliacaoInicial } from "./fluxo.ts";
import { MENU, tratarMenu, NAO_TRATADO, menuDaFase, podeAbrir } from "./menu.ts";
import { MARCA, CANAL_DIRETO } from "./marca.ts";

const DT = MARCA.diretorTecnico;
const TERMO_VERSAO = Deno.env.get("TERMOS_VERSAO") ?? "v0-rascunho";
const LINK_TERMOS = MARCA.linkTermos;
const LINK_AVALIACAO = MARCA.linkAvaliacao;
/** true: quem chega direto ao WhatsApp faz a triagem inteira aqui, sem passar pelo questionário do site. */
const TRIAGEM_WHATSAPP = Deno.env.get("TRIAGEM_WHATSAPP") === "true";
const MSG_CONSENT = () => `Antes de seguir, duas autorizações:\n\n1. Telessaúde: o acompanhamento é feito a distância, com consentimento livre e esclarecido (Lei 14.510/2022). Você pode pedir atendimento presencial sempre que quiser, e o médico também pode indicá-lo.\n\n2. Inteligência artificial: parte da jornada é conduzida por assistentes de IA treinados nos protocolos da equipe. Eles organizam perguntas e orientam hábitos; as respostas individuais são revisadas pela equipe antes do envio, e as decisões clínicas são sempre de um médico. Você pode recusar a IA e seguir só com a equipe.\n\nTermos: ${LINK_TERMOS}`;

type Ctx = { qid?: string; idx?: number; item_id?: string; resposta_id?: string; respostas?: Record<string, unknown>; tentativas?: number; arquivo_tipo?: string; angulo?: string | null; estado_anterior?: string; campo?: string; modo?: "receita" | "cadastro"; msg_final?: string; exames?: string; n?: number; ag_id?: string; conf_peso_max?: boolean; sem_email?: boolean };

// deno-lint-ignore no-explicit-any
/** Formas equivalentes de um celular brasileiro no WhatsApp (com e sem o nono dígito). */
/** Prazo público da análise da avaliação (o mesmo prometido na landing). */
const PRAZO_ANALISE_H = 48;
/** Pergunta atual do questionário, localizada pelo id (posição só como reserva de contextos antigos da mesma versão). */
function itemAtual(ctx: Ctx) {
  const q = ctx.qid ? QUESTIONARIOS[ctx.qid] : null; if (!q) return null;
  const achado = ctx.item_id ? q.itens.find((i) => i.id === ctx.item_id) : null;
  if (achado) return achado;
  // contexto antigo (posição de outra versão) ou item que deixou de existir: a próxima pergunta ainda não respondida
  if (!ctx.item_id && !(q.versao >= 4 && ctx.qid === "triagem_inicial") && q.itens[ctx.idx ?? -1]) return q.itens[ctx.idx!];
  const p = proximoItem(q, -1, ctx.respostas ?? {});
  return p >= 0 ? q.itens[p] : null;
}

/**
 * Vários exames enviados em sequência chegam como webhooks separados e quase simultâneos.
 * Só o arquivo mais antigo do lote (últimos 15 s) responde, e espera alguns segundos para contar os demais.
 */
export async function loteDeExames(s: any, pacienteId: string, arquivoId: string, esperaMs = 6000): Promise<{ responder: boolean; total: number }> {
  const desde = () => new Date(Date.now() - 15_000).toISOString();
  const { data: antes } = await s.from("arquivos").select("id, created_at").eq("paciente_id", pacienteId).eq("tipo", "exame").gte("created_at", desde()).order("created_at").order("id");
  if (antes?.length && antes[0].id !== arquivoId) return { responder: false, total: 0 };
  if (esperaMs) await new Promise((r) => setTimeout(r, esperaMs));
  const inicio = antes?.[0]?.created_at ?? desde();
  const { count } = await s.from("arquivos").select("id", { count: "exact", head: true }).eq("paciente_id", pacienteId).eq("tipo", "exame").gte("created_at", inicio);
  return { responder: true, total: Math.max(1, count ?? 1) };
}

export function variantesBR(waId: string): string[] {
  const d = String(waId ?? "").replace(/\D/g, "");
  if (!d.startsWith("55")) return [d];
  if (d.length === 13 && d[4] === "9") return [d, d.slice(0, 4) + d.slice(5)];
  if (d.length === 12 && /[6-9]/.test(d[4])) return [d, d.slice(0, 4) + "9" + d.slice(4)];
  return [d];
}

const ESTADOS_TEMPORARIOS = ["coleta_email", "coleta_dados", "aguardando_arquivo"];

/** CPF (com ou sem pontuação) vira ***.***.***-NN antes de ir para o histórico. */
export function mascararDocumentos(t: string): string {
  return (t ?? "").replace(/(?<!\d)(\d{3})\.?(\d{3})\.?(\d{3})-?(\d{2})(?!\d)/g, (full, a, b, c, d) => (validarCPF(a + b + c + d) ? `***.***.***-${d}` : full));
}
// deno-lint-ignore no-explicit-any
function mascararPayload(m: Record<string, any>) {
  if (!m?.text?.body) return m;
  return { ...m, text: { ...m.text, body: mascararDocumentos(m.text.body) } };
}

/** Erro inesperado no fluxo: o paciente nunca fica no silêncio. Avisa, passa para a equipe e registra a falha. */
// deno-lint-ignore no-explicit-any
export async function avisarFalha(m: Record<string, any>, erro: unknown) {
  const s = db();
  try {
    const { data: pac } = await s.from("pacientes").select("id").eq("wa_id", m.from).maybeSingle();
    if (!pac) return;
    const { data: conv } = await s.from("conversas").select("id").eq("paciente_id", pac.id).maybeSingle();
    const { data: ja } = await s.from("tarefas").select("id").eq("paciente_id", pac.id).eq("tipo", "escalonamento_conversa").ilike("descricao", "Falha técnica%").in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle();
    if (!ja) await s.from("tarefas").insert({ paciente_id: pac.id, tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: new Date(Date.now() + 3600 * 1000).toISOString(), descricao: `Falha técnica no fluxo automático: ${String((erro as Error)?.message ?? erro).slice(0, 300)}. Assumir a conversa.` });
    if (conv) await s.from("conversas").update({ modo: "humano" }).eq("id", conv.id);
    const t = `Tive um problema técnico para seguir agora, desculpe. Já avisei a equipe, que continua com você por aqui ${prazoEquipe()}. Se for urgente, ligue 192.`;
    const r = await wa.texto(m.from, t);
    if (conv) await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: t });
  } catch (e) { console.error("falha ao avisar falha", e); }
}

export async function processar(m: Record<string, any>, contato?: Record<string, any>) {
  const s = db();
  const waId: string = m.from;
  const textoLivre: string = m.text?.body ?? m.button?.text ?? "";
  const idInterativo: string | undefined = m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id ?? m.button?.payload;
  const exibido = textoLivre || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || `[${m.type}]`;

  // Paciente e conversa
  let { data: pac } = await s.from("pacientes").select("*").eq("wa_id", waId).maybeSingle();
  if (!pac) {
    // Brasil: o WhatsApp pode identificar o celular com ou sem o nono dígito. Quem se cadastrou pela landing
    // com o número digitado é encontrado pela outra forma, e o cadastro passa a usar o identificador real.
    const alt = variantesBR(waId).filter((v) => v !== waId);
    if (alt.length) {
      const { data: outro } = await s.from("pacientes").select("*").in("wa_id", alt).limit(1).maybeSingle();
      if (outro) {
        await s.from("pacientes").update({ wa_id: waId }).eq("id", outro.id);
        await s.from("auditoria").insert({ acao: "WA_ID_NORMALIZADO", tabela: "pacientes", registro_id: outro.id, dados: { motivo: "nono dígito" } });
        pac = { ...outro, wa_id: waId };
      }
    }
  }
  if (!pac) ({ data: pac } = await s.from("pacientes").insert({ wa_id: waId, nome: contato?.profile?.name ?? null }).select().single());
  let { data: conv } = await s.from("conversas").select("*").eq("paciente_id", pac.id).maybeSingle();
  if (!conv) ({ data: conv } = await s.from("conversas").insert({ paciente_id: pac.id }).select().single());

  // Idempotência: a Meta pode reenviar o mesmo evento
  const { error: dup } = await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "entrada", autor: "paciente", wa_message_id: m.id, tipo: m.type, conteudo: mascararDocumentos(exibido), payload: mascararPayload(m) });
  if (dup?.code === "23505") return;
  // ✓✓ azul; "digitando..." só fora do modo humano ou quando a mensagem é um comando que o sistema responde na hora
  wa.marcarLida(m.id, conv.modo !== "humano" || comandoNoModoHumano(m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id ?? "", m.text?.body ?? "")).catch(() => {});
  await s.from("conversas").update({ ultima_entrada_em: new Date().toISOString() }).eq("id", conv.id);
  // Resposta a contato automático recente (taxa de resposta por regra da régua)
  await s.from("regua_envios").update({ status: "respondido", respondido_em: new Date().toISOString() }).eq("paciente_id", pac.id).eq("status", "enviado").gte("enviado_em", new Date(Date.now() - 48 * 3600 * 1000).toISOString());

  // Estados temporários expiram: quem some por 12 h e volta não fica preso numa pergunta antiga
  const ultimaAntes = conv.ultima_entrada_em ? +new Date(conv.ultima_entrada_em) : 0;
  if (ESTADOS_TEMPORARIOS.includes(conv.estado) && ultimaAntes && Date.now() - ultimaAntes > 12 * 3600 * 1000) {
    const voltar = (conv.contexto?.estado_anterior as string) || "acompanhamento";
    await s.from("conversas").update({ estado: voltar, contexto: {} }).eq("id", conv.id);
    conv.estado = voltar; conv.contexto = {};
  }
  // Coleta de e-mail: só trata como e-mail o que parece e-mail (ou um "não"); o resto sai da coleta e segue o fluxo normal
  if (conv.estado === "coleta_email" && textoLivre && !textoLivre.includes("@") && !/^(n[aã]o|pular|prefiro n[aã]o|sem e-?mail|depois)\b/i.test(textoLivre.trim())) {
    await s.from("conversas").update({ estado: "acompanhamento", contexto: {} }).eq("id", conv.id);
    conv.estado = "acompanhamento"; conv.contexto = {};
  }
  const ctx: Ctx = conv.contexto ?? {};
  // Nunca a mesma resposta duas vezes seguidas: na 2ª vez, ajuda contextual; se nem isso resolver, a equipe assume
  let checouRepeticao = false;
  const enviar = async (fn: () => Promise<wa.Envio>, conteudo: string, autor: "ia" | "sistema" = "sistema"): Promise<void> => {
    if (!checouRepeticao) {
      checouRepeticao = true;
      const { data: ult } = await s.from("mensagens").select("conteudo, created_at, autor").eq("conversa_id", conv.id).eq("direcao", "saida").order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (ult && ult.autor !== "profissional" && seriaRepeticao(conteudo, { conteudo: ult.conteudo, em: ult.created_at })) {
        if (conteudo.startsWith("ajuda:")) {
          await s.from("conversas").update({ modo: "humano" }).eq("id", conv.id);
          await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: "Paciente sem conseguir avançar no fluxo automático (ajuda repetida). Assumir a conversa." });
          const t = `Vou chamar alguém da equipe para te ajudar pessoalmente. A resposta chega por aqui ${prazoEquipe()}.`;
          return enviar(() => wa.texto(waId, t), "escalado: repetição");
        }
        const a = ajudaContextual(conv.estado, ctx);
        return enviar(() => wa.botoes(waId, a.texto, a.botoes), a.rotulo);
      }
    }
    const r = await fn();
    await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "saida", autor, wa_message_id: r.id, conteudo, payload: r.body ?? null, tipo: String(r.body?.type ?? "text") });
  };
  const setEstado = (estado: string, contexto: Ctx = ctx, extra: Record<string, unknown> = {}) =>
    s.from("conversas").update({ estado, contexto, ...extra }).eq("id", conv.id);
  // Uma conversa com a equipe por paciente: se já há uma aberta, a mensagem nova atualiza essa tarefa (e sobe a prioridade
  // se for o caso) em vez de criar outra. Tipos clínicos (urgência, evento adverso, retorno, revisão) seguem criando a sua.
  const PRI: Record<string, number> = { baixa: 0, normal: 1, alta: 2, urgente: 3 };
  const criarTarefa = async (t: Record<string, unknown>) => {
    if (t.tipo === "escalonamento_conversa") {
      const { data: aberta } = await s.from("tarefas").select("id, descricao, prioridade, sla_ate").eq("paciente_id", pac.id).eq("tipo", "escalonamento_conversa").in("status", ["aberta", "em_andamento"]).order("created_at").limit(1).maybeSingle();
      if (aberta) {
        const hora = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
        const base = String(aberta.descricao ?? "").split("\n— ")[0];
        const upd: Record<string, unknown> = { descricao: `${base}\n— Atualizado às ${hora}: ${String(t.descricao ?? "").slice(0, 200)}` };
        if ((PRI[String(t.prioridade)] ?? 1) > (PRI[aberta.prioridade] ?? 1)) {
          upd.prioridade = t.prioridade;
          if (t.sla_ate && (!aberta.sla_ate || String(t.sla_ate) < aberta.sla_ate)) upd.sla_ate = t.sla_ate;
        }
        return await s.from("tarefas").update(upd).eq("id", aberta.id).select().single();
      }
    }
    return await s.from("tarefas").insert({ paciente_id: pac.id, ...t }).select().single();
  };

  // ---------- coleta de dados para a receita ----------
  async function coletarDados(inicio: boolean, modoInicial: "receita" | "cadastro" = "receita", extraCtx: Ctx = {}): Promise<unknown> {
    const { data: p } = await s.from("pacientes").select("*").eq("id", pac.id).single();
    const modo = inicio ? modoInicial : (ctx.modo ?? "receita");
    const base: Ctx = inicio ? { ...extraCtx, modo } : { modo, msg_final: ctx.msg_final, exames: ctx.exames, sem_email: ctx.sem_email };
    // Cadastro (após a triagem): só o necessário para identificar e localizar (UF da telemedicina). CPF e número ficam para a receita (LGPD, minimização).
    const ORDEM = modo === "cadastro" ? ["nome", "data_nascimento", "endereco"] : ["nome", "cpf", "data_nascimento", "endereco", "numero", "email"];
    const pend = () => { const f = faltantes(p!).map((x) => x.campo); return ORDEM.filter((c) => c === "numero" ? (!!p!.cep && !p!.numero) : c === "endereco" ? (!p!.cep || !p!.cidade) : c === "email" ? (!p!.email && !base.sem_email) : f.includes(c)); };
    const perguntar = async (campo: string, extra = "") => {
      await setEstado("coleta_dados", { ...base, campo });
      const T: Record<string, string> = {
        nome: "Qual o seu *nome completo*? (como no documento)",
        cpf: "Qual o seu *CPF*? (só números)",
        email: "Qual o seu *e-mail*? Usamos para enviar a receita e avisos do tratamento. Se não tiver, responda \"não tenho\".",
        data_nascimento: "Qual a sua *data de nascimento*? (ex.: 19/12/1990)",
        endereco: modo === "cadastro" ? "Qual o *CEP* da sua casa? (usamos para saber sua cidade e estado)" : "Qual o *CEP* do endereço onde você quer receber o medicamento?",
        numero: `Endereço: ${p!.logradouro || "(rua não encontrada)"}, ${p!.bairro || ""} — ${p!.cidade}/${p!.uf}.\nQual o *número* e o *complemento*? (ex.: 243, apto 32 — ou 243, sem complemento)`,
      };
      if (campo === "tabagismo") return enviar(() => wa.botoes(waId, `${extra}Última: você fuma (cigarro, vape ou outro)?`, [{ id: "tab:nunca", titulo: "Nunca fumei" }, { id: "tab:ex", titulo: "Já fumei, parei" }, { id: "tab:atual", titulo: "Fumo atualmente" }]), "pergunta tabagismo");
      const t = extra + T[campo]; return enviar(() => wa.texto(waId, t), t);
    };
    if (inicio) {
      const l = pend();
      if (!l.length) { await setEstado("acompanhamento", {}); return enviar(() => wa.texto(waId, "Seus dados para a receita já estão completos. Obrigado!"), "dados completos"); }
      return perguntar(l[0], modo === "cadastro"
        ? "Vamos lá! Seus dados ficam protegidos e são usados no seu cadastro de paciente, como em qualquer clínica.\n\n"
        : "Vamos lá! Seus dados ficam protegidos e são usados só para emitir a receita que o médico indicou.\n\n");
    }
    const campo = String(ctx.campo ?? ""); const v = idInterativo === "dados:parar" ? "depois" : textoLivre.trim();
    if (idInterativo === "dados:repetir") return perguntar(campo);
    // Saída da coleta: o paciente nunca fica preso num loop de perguntas
    if (/^(cancelar|sair|parar|depois|agora n[aã]o|mais tarde|erro)\b/i.test(v)) {
      await setEstado(modo === "cadastro" ? "aguardando_medico" : "acompanhamento", {});
      const t = "Tudo bem, paramos por aqui. Quando quiser continuar, digite *dados*. Se algo deu errado, digite *equipe* que alguém fala com você.";
      return enviar(() => wa.texto(waId, t), t);
    }
    const upd: Record<string, unknown> = {};
    if (campo === "nome") {
      const n = v.replace(/\s+/g, " ").trim();
      if (n.split(" ").length < 2 || /\d/.test(n) || n.length > 120) return perguntar("nome", "Preciso do nome e sobrenome, sem números. ");
      upd.nome = n;
    } else if (campo === "email") {
      if (/^(n[aã]o tenho|n[aã]o|sem e-?mail|pular)\b/i.test(v)) { base.sem_email = true; }
      else { const e = v.toLowerCase(); if (!emailValido(e)) return perguntar("email", "Esse e-mail não parece válido. "); upd.email = e; }
    } else if (campo === "cpf") { const c = validarCPF(v); if (!c) return perguntar("cpf", "Esse CPF não parece válido. "); upd.cpf = c; }
    else if (campo === "data_nascimento") { const d = normalizarNascimento(v); if (!d) return perguntar("data_nascimento", "Não entendi a data (ou ela indica menos de 18 anos). "); upd.data_nascimento = d; }
    else if (campo === "endereco") {
      const cep = normalizarCEP(v);
      if (!cep) return perguntar("endereco", "Preciso do CEP com 8 números (ex.: 05411-000). ");
      const e = await buscarCEP(cep).catch(() => null);
      if (e) Object.assign(upd, { cep: e.cep, logradouro: e.logradouro || null, bairro: e.bairro || null, cidade: e.cidade, uf: e.uf, endereco_validado: true }); else upd.cep = cep;
      // CEP já gravado (ex.: o da triagem, quando o ViaCEP falhou e a cidade ficou vazia) não pode virar "CEP inválido" em loop:
      // aceita o CEP de novo e só refaz a checagem de cobertura se ele mudou
      if (!p!.cep || normalizarCEP(String(p!.cep)) !== cep) {
        const ok = await verificarCobertura(s, cep, (upd.uf as string) ?? null);
        Object.assign(upd, ok ? { fora_cobertura: false, aviso_entrega_desde: null } : { fora_cobertura: true, aviso_entrega_desde: new Date().toISOString() });
        if (!ok && modo === "cadastro") { const t = mensagemForaCobertura((upd.cidade as string) ?? null, (upd.uf as string) ?? null); await enviar(() => wa.texto(waId, t), "aviso fora da cobertura"); }
      }
      if (!upd.cidade) { await setEstado("coleta_dados", { ...base, campo: "endereco_manual" }); await s.from("pacientes").update(upd).eq("id", pac.id); const t = "Não encontrei esse CEP. Escreva o endereço assim: *Rua, número, complemento, bairro, cidade/UF*."; return enviar(() => wa.texto(waId, t), t); }
    } else if (campo === "endereco_manual") {
      const partes = v.split(",").map((x) => x.trim()).filter(Boolean); const cu = (partes.at(-1) ?? "").match(/^(.+?)\s*[\/\-]\s*([A-Za-z]{2})$/);
      if (partes.length < 4 || !cu) { await setEstado("coleta_dados", { ...base, campo: "endereco_manual" }); const t = "Não consegui separar o endereço. Use vírgulas: *Rua X, 243, apto 32, Bairro, Cidade/UF*."; return enviar(() => wa.texto(waId, t), t); }
      Object.assign(upd, { logradouro: partes[0], numero: partes[1], complemento: partes.length > 4 ? partes.slice(2, -2).join(", ") : null, bairro: partes.at(-2), cidade: cu[1], uf: cu[2].toUpperCase(), endereco_validado: false });
    } else if (campo === "numero") {
      const m = v.match(/^\s*(\d+[A-Za-z]?|s\/?n)\s*,?\s*(.*)$/i); if (!m) return perguntar("numero", "Comece pelo número (ex.: 243, apto 32). ");
      upd.numero = m[1].toUpperCase().replace("S/N", "S/N"); upd.complemento = /^(sem|nenhum|-)?\s*(complemento)?$/i.test(m[2]) ? null : m[2];
    } else if (campo === "tabagismo") {
      const id = idInterativo?.startsWith("tab:") ? idInterativo.slice(4) : /nunca/i.test(v) ? "nunca" : /parei|ex/i.test(v) ? "ex" : /fumo|sim/i.test(v) ? "atual" : null;
      if (!id) return perguntar("tabagismo");
      upd.tabagismo = id;
    } else return NAO_TRATADO;
    if (Object.keys(upd).length) await s.from("pacientes").update(upd).eq("id", pac.id); Object.assign(p!, upd);
    await s.from("auditoria").insert({ acao: "DADOS_RECEITA", tabela: "pacientes", registro_id: pac.id, dados: { campos: Object.keys(upd) } });
    const l = pend();
    if (l.length) return perguntar(l[0], "Anotado ✓ ");
    if (modo === "cadastro") return fecharTriagem(base.msg_final ?? "Cadastro completo ✓ O médico vai revisar sua avaliação e responde por aqui.", base.exames);
    await setEstado("acompanhamento", {});
    await s.from("tarefas").update({ descricao: "Emitir a receita na plataforma (Memed): dados do paciente completos; pacote pronto na ficha, aba Prescrição." }).eq("paciente_id", pac.id).eq("tipo", "renovacao_receita").in("status", ["aberta", "em_andamento"]);
    return enviar(() => wa.texto(waId, "Pronto, dados completos ✓ O médico vai emitir a sua receita digital e eu te envio aqui assim que estiver assinada."), "dados completos");
  }

  // Origem: código HM da landing ou referência de botão (#BOTAO.canal.campanha) liga a conversa ao canal certo
  if (textoLivre && conv.estado !== "questionario") {
    const v = await vincularConversa(waId, textoLivre, pac.id).catch((e) => { console.error("vincularConversa", e); return null; });
    if (v?.tipo === "avaliacao") {
      if (v.paciente_id && v.paciente_id !== pac.id) {
        // O número informado no site não é o que abriu a conversa: a equipe unifica antes de seguir
        await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: `A avaliação ${v.codigo} foi enviada pela landing com outro número de WhatsApp. Unificar o cadastro com este número antes de seguir.` });
        await setEstado(conv.estado, ctx, { modo: "humano" });
        const t = `Recebemos sua avaliação (código ${v.codigo}). O número informado no site é diferente deste, então a equipe vai unificar seu cadastro e responde por aqui ${prazoEquipe()}.`;
        return enviar(() => wa.texto(waId, t), "avaliação landing: número diferente");
      }
      const primeiro = String(pac.nome ?? "").split(" ")[0] || null;
      const msg = mensagemAvaliacaoRecebida(primeiro, v.codigo, DT);
      await enviar(() => wa.botoes(waId, msg, [{ id: "ia:recusar", titulo: "Prefiro sem IA" }]), `avaliação recebida (${v.codigo})`);
      // Só o complemento do que faltou na landing (as respostas do site já estão no motor)
      if (conv.estado === "boas_vindas_site" && ctx.respostas) return iniciarQuestionario("triagem_inicial", "Para completar, faltam algumas perguntas de segurança que o médico precisa.", ctx.respostas, ctx.resposta_id);
      return;
    }
  }

  // 0) Arquivo recebido (exame, foto): guarda no prontuário antes de qualquer outra coisa
  let arquivo: { id: string; paciente_id: string; caminho: string; mime: string; tipo: string; metadados: Record<string, unknown> } | null = null;
  let midiaFalhou = false;
  if (["image", "document"].includes(m.type)) {
    const tipoArq = (conv.estado === "aguardando_arquivo" ? ctx.arquivo_tipo : m.type === "document" ? "exame" : "documento") as TipoArquivo;
    arquivo = await salvarMidia(s, pac.id, m, tipoArq, ctx.angulo ? { angulo: ctx.angulo } : {});
    midiaFalhou = !arquivo;
  }

  // 1) Sinal de alerta — sempre primeiro, sem IA
  if (textoLivre) {
    const tri = triarTexto(textoLivre);
    if (tri.alerta) {
      await criarTarefa({ tipo: "urgencia", prioridade: "urgente", sla_ate: horasDepois(0.25), descricao: `Alerta no WhatsApp (${tri.codigos.join(", ")}): "${textoLivre.slice(0, 300)}"` });
      for (const c of tri.codigos) if (EVENTOS[c]) await s.from("eventos_adversos").insert({ paciente_id: pac.id, codigo: c, descricao: textoLivre.slice(0, 500), gravidade: EVENTOS[c].gravidade, notificar_vigimed: ["grave", "sinal_alerta"].includes(EVENTOS[c].gravidade) });
      await setEstado(conv.estado, ctx, { modo: "humano" });
      const msg = tri.codigos.includes("ideacao_suicida")
        ? "Obrigado por nos contar. Você não está sozinho(a). Uma pessoa da nossa equipe vai falar com você agora. Se estiver em risco imediato, ligue 192 (SAMU) ou 188 (CVV, 24 h, gratuito)."
        : "Entendi. Isso precisa de atenção de um profissional. Se a pessoa estiver com dor muito forte, desmaio, falta de ar ou piora rápida, procure o pronto-socorro ou ligue 192. Já acionei a equipe médica, que vai falar com você em instantes. Se estiver usando a medicação, não aplique a próxima dose até falar com o médico.";
      return enviar(() => wa.texto(waId, msg), msg);
    }
    // Sinais de risco alimentar ou emocional sem urgência imediata: humano em até 2 h, sem IA (categoria nunca libera).
    // Se a equipe já conduz a conversa, só registra a tarefa (se não houver) e segue para o modo humano.
    if (tri.cuidado.length && conv.modo === "humano") {
      const { data: ja } = await s.from("tarefas").select("id").eq("paciente_id", pac.id).eq("tipo", "saude_mental").in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle();
      if (!ja) await criarTarefa({ tipo: "saude_mental", prioridade: "alta", sla_ate: horasDepois(2), descricao: `Sinal de cuidado (${tri.cuidado.join(", ")}): "${textoLivre.slice(0, 300)}"` });
    }
    if (tri.cuidado.length && conv.modo !== "humano") {
      const { data: ja } = await s.from("tarefas").select("id").eq("paciente_id", pac.id).eq("tipo", "saude_mental").in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle();
      if (!ja) await criarTarefa({ tipo: "saude_mental", prioridade: "alta", sla_ate: horasDepois(2), descricao: `Sinal de cuidado (${tri.cuidado.join(", ")}): "${textoLivre.slice(0, 300)}"` });
      await setEstado(conv.estado, ctx, { modo: "humano" });
      const msg = "Obrigado por confiar isso a nós. É importante e uma pessoa da equipe vai conversar com você por aqui ainda hoje. Se em algum momento sentir que não está seguro(a), ligue 188 (CVV, 24 h, gratuito) ou 192.";
      return enviar(() => wa.texto(waId, msg), msg);
    }
  }

  // Resposta à proposta de encaminhamento a parceiro (aceite registra o consentimento de compartilhamento)
  if (idInterativo?.startsWith("enc:")) {
    const [, op, encId] = idInterativo.split(":");
    const { data: enc } = await s.from("encaminhamentos").select("id, area, status, paciente_id, parceiros(nome)").eq("id", encId).maybeSingle();
    if (!enc || enc.paciente_id !== pac.id) return;
    if (enc.status !== "proposto") { const t = "Essa proposta já foi respondida. Se quiser mudar, responda \"equipe\"."; return enviar(() => wa.texto(waId, t), t); }
    const AREA_TAREFA: Record<string, string> = { psicologia: "psicologia", nutricao: "nutricao", exercicio: "educacao_fisica" };
    if (op === "s") {
      const { data: cons } = await s.from("consentimentos").insert({ paciente_id: pac.id, tipo: "compartilhamento_parceiro", versao_termo: TERMO_VERSAO, aceito: true, canal: "whatsapp", evidencia: { wa_message_id: m.id, encaminhamento_id: enc.id } }).select("id").single();
      await s.from("encaminhamentos").update({ status: "aceito", consentimento_id: cons?.id ?? null, updated_at: new Date().toISOString() }).eq("id", enc.id);
      // deno-lint-ignore no-explicit-any
      const parceiro = (enc as any).parceiros?.nome;
      await criarTarefa({ tipo: AREA_TAREFA[enc.area] ?? "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(48), descricao: `Paciente aceitou encaminhamento (${enc.area}${parceiro ? `, ${parceiro}` : ""}). Concluir com o parceiro e registrar o retorno na ficha.` });
      const t = "Combinado! A equipe vai organizar o encaminhamento e te passa os próximos passos por aqui.";
      return enviar(() => wa.texto(waId, t), t);
    }
    await s.from("encaminhamentos").update({ status: "recusado", updated_at: new Date().toISOString() }).eq("id", enc.id);
    const t = "Tudo bem, respeitamos sua decisão. Se mudar de ideia ou quiser conversar sobre isso, é só responder \"equipe\".";
    return enviar(() => wa.texto(waId, t), t);
  }

  // 2) Modo humano: a equipe conduz pelo console. Menu e andamento continuam funcionando; o resto vai para a equipe,
  //    e o paciente nunca fica no silêncio quando pergunta ("?", "humano", "equipe") ou depois de 10 min sem resposta.
  if (conv.modo === "humano" && !comandoNoModoHumano(idInterativo ?? "", textoLivre)) {
    // Só mensagem com conteúdo entra na tarefa da equipe. Agradecimento, cobrança ("?", "oi", "humano") e emoji
    // ficam no histórico da conversa (a equipe vê na caixa de conversas), sem virar tarefa.
    if (mensagemRelevante(textoLivre, m.type)) await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: `Mensagem do paciente: "${exibido.slice(0, 200)}"` });
    const { data: us } = await s.from("mensagens").select("created_at, conteudo, autor").eq("conversa_id", conv.id).eq("direcao", "saida").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (us?.autor === "profissional" && !precisaAvisoHumano(us.created_at)) return; // a equipe está conversando agora
    const aviso = avisoModoHumano(us ? { conteudo: us.conteudo, em: us.created_at } : null, textoLivre || idInterativo || "");
    if (aviso === "primeiro") return enviar(() => wa.texto(waId, `Recebi sua mensagem. Ela já está com a equipe, que responde por aqui ${prazoEquipe()}.`), "ack humano");
    if (aviso === "lembrete") return enviar(() => wa.botoes(waId, `Continuo aqui. Sua mensagem foi passada para a equipe, que responde por aqui ${prazoEquipe()}. Enquanto isso, posso mostrar o andamento da sua avaliação ou abrir o menu. Em caso de urgência, ligue 192.`, [{ id: "status", titulo: "Ver andamento" }, { id: "menu", titulo: "Menu" }]), "ack humano: lembrete");
    return;
  }

  if (idInterativo === "humano" || (textoLivre.length <= 40 && /\b(equipe|atendente|humano|algu[eé]m da equipe|falar com algu[eé]m|pessoa de verdade)\b/i.test(textoLivre))) {
    await setEstado(conv.estado, ctx, { modo: "humano" });
    await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: "Paciente pediu para falar com a equipe" });
    return enviar(() => wa.texto(waId, `Certo! Chamei alguém da equipe, que responde por aqui ${prazoEquipe()}.`), "escalonado");
  }

  // Paciente perdido: explica o passo atual e oferece saídas (nunca repete a última pergunta sem contexto)
  if (textoLivre && sinalFrustracao(textoLivre)) {
    const a = ajudaContextual(conv.estado, ctx);
    return enviar(() => wa.botoes(waId, a.texto, a.botoes), a.rotulo);
  }
  // Contexto de questionário antigo ou corrompido (sem qid válido): recomeça pelo passo seguro, que confere os
  // consentimentos já dados e retoma a avaliação, em vez de quebrar
  if (["questionario", "questionario_pausado"].includes(conv.estado) && !(ctx.qid && QUESTIONARIOS[ctx.qid])) {
    await setEstado("boas_vindas_site", { respostas: {} });
    conv.estado = "boas_vindas_site";
  }
  // Botões da ajuda no questionário: repetir, pausar e retomar (respostas ficam salvas)
  if (idInterativo === "q:repetir" && conv.estado === "questionario" && ctx.qid) {
    const item = itemAtual(ctx);
    if (!item) return enviar(() => wa.botoes(waId, "Não encontrei a pergunta em que você parou. Toque em Continuar que eu sigo de onde der.", [{ id: "q:continuar", titulo: "Continuar" }]), "repetir sem item");
    return enviar(() => wa.perguntar(waId, item, ""), item.texto);
  }
  // Recusa da IA a qualquer momento (Res. CFM 2.454/2026): perguntas de segurança seguem fixas, dúvidas vão para a equipe
  if (idInterativo === "ia:recusar") {
    await s.from("consentimentos").insert({ paciente_id: pac.id, tipo: "uso_ia", versao_termo: TERMO_VERSAO, aceito: false, canal: "whatsapp", evidencia: { wa_message_id: m.id, origem: "recusa no WhatsApp" } });
    await s.from("conversas").update({ sem_ia: true }).eq("id", conv.id);
    conv.sem_ia = true;
    const t = `Combinado: seguimos sem inteligência artificial. As perguntas de segurança continuam automáticas (são fixas, sem IA) e toda dúvida que você escrever vai direto para a equipe.${conv.estado === "questionario" ? " Pode responder a última pergunta normalmente." : ""}`;
    return enviar(() => wa.texto(waId, t), "sem IA");
  }
  if (idInterativo === "consent:repetir") {
    const msg = MSG_CONSENT();
    await setEstado("consent_canal", ctx.respostas ? ctx : { respostas: {} });
    return enviar(() => wa.botoes(waId, msg, [{ id: "canal:s", titulo: "Autorizo os dois" }, { id: "canal:semia", titulo: "Só telessaúde" }, { id: "canal:n", titulo: "Não autorizo" }]), "consentimento (repetido)");
  }
  if (conv.estado === "questionario" && (idInterativo === "q:pausar" || /^(pausar|pausa|depois|continuo depois|termino depois|mais tarde|agora n[aã]o( posso)?|parar( agora)?|sair)\.?$/i.test(textoLivre.trim()))) {
    await setEstado("questionario_pausado", ctx);
    const t = "Combinado! Suas respostas ficaram salvas. Quando quiser continuar, toque no botão ou escreva *continuar*.";
    return enviar(() => wa.botoes(waId, t, [{ id: "q:continuar", titulo: "Continuar agora" }]), "questionário pausado");
  }
  if (conv.estado === "questionario_pausado" && (idInterativo === "q:continuar" || /^(continuar|seguir|retomar|voltar|vamos)\b/i.test(textoLivre.trim()))) {
    const q0 = QUESTIONARIOS[ctx.qid!];
    let item = itemAtual(ctx);
    if (!item) { const p = proximoItem(q0, -1, ctx.respostas ?? {}); if (p < 0) return concluirQuestionario(q0.id, ctx.respostas ?? {}); item = q0.itens[p]; }
    await setEstado("questionario", { ...ctx, idx: q0.itens.indexOf(item), item_id: item.id, tentativas: 0 });
    await enviar(() => wa.texto(waId, "Vamos lá, de onde paramos:"), "questionário retomado");
    return enviar(() => wa.perguntar(waId, item, ""), item.texto);
  }

  // Questionário pausado: se a pessoa digitar uma resposta válida para a pergunta pendente, retoma sem cerimônia
  if (conv.estado === "questionario_pausado" && ctx.qid && textoLivre && !/^(menu|in[ií]cio|ajuda|op[cç][oõ]es|equipe|humano|atendente|status|andamento)$/i.test(textoLivre.trim())) {
    const pend = itemAtual(ctx);
    if (pend && interpretar(pend, textoLivre) !== undefined) { await setEstado("questionario", { ...ctx, item_id: pend.id, idx: QUESTIONARIOS[ctx.qid].itens.indexOf(pend) }); conv.estado = "questionario"; ctx.item_id = pend.id; }
  }
  // 3) Menu do app: disponível depois que a jornada começou (fora de questionário e de consentimento)
  const emFluxoFechado = ["questionario", "consent_canal"].includes(conv.estado);
  if (idInterativo === "menu" || /^(menu|in[ií]cio|ajuda|op[cç][oõ]es)$/i.test(textoLivre.trim())) {
    if (!emFluxoFechado || /^menu$/i.test(textoLivre.trim()) || idInterativo === "menu") {
      // pausa o questionário sem perder o ponto: "continuar", "Começar avaliação" ou uma resposta válida retomam
      if (conv.estado === "questionario") await setEstado("questionario_pausado", ctx);
      return enviar(() => wa.lista(waId, MENU.texto, "Abrir menu", menuDaFase(pac.etapa)), "menu");
    }
  }
  if (idInterativo === "dose:ok") {
    const { data: rx } = await s.from("receitas").select("id, dose_mg").eq("paciente_id", pac.id).neq("status", "cancelada").order("created_at", { ascending: false }).limit(1).maybeSingle();
    await s.from("doses").insert({ paciente_id: pac.id, receita_id: rx?.id ?? null, dose_mg: rx?.dose_mg ?? 0, fonte: "lembrete" });
    const t = "Registrado ✓ Boa semana! Se sentir algum efeito, é só escrever aqui.";
    return enviar(() => wa.texto(waId, t), t);
  }
  if (conv.estado !== "questionario" && /^(parar|pare|sair da lista|n[aã]o quero (mais )?(receber|mensagens|dicas))\b/i.test(textoLivre.trim())) {
    await s.from("pacientes").update({ optout_proativo: true, optout_em: new Date().toISOString() }).eq("id", pac.id);
    const t = "Combinado: você não vai mais receber dicas e lembretes automáticos. Mantemos só o essencial para a sua segurança (check-in do tratamento e avisos clínicos). Para voltar a receber, digite *voltar*.";
    return enviar(() => wa.texto(waId, t), t);
  }
  if (conv.estado !== "questionario" && /^voltar( a receber)?$/i.test(textoLivre.trim()) && pac.optout_proativo) {
    await s.from("pacientes").update({ optout_proativo: false, optout_em: null }).eq("id", pac.id);
    const t = "Pronto, você volta a receber nossas dicas e lembretes.";
    return enviar(() => wa.texto(waId, t), t);
  }
  // E-mail para lembretes da consulta (pedido logo após marcar)
  if (idInterativo === "email:pular" || (conv.estado === "coleta_email" && textoLivre && !idInterativo)) {
    const v = textoLivre.trim().toLowerCase();
    if (idInterativo === "email:pular" || /^(n[aã]o|pular|prefiro n[aã]o|sem e-?mail|depois)\b/.test(v)) {
      await setEstado("acompanhamento", {});
      const t = "Sem problema. Os avisos da consulta chegam por aqui. Para ver ou remarcar, digite *consulta*.";
      return enviar(() => wa.texto(waId, t), t);
    }
    if (!emailValido(v)) return enviar(() => wa.botoes(waId, "Esse e-mail não parece válido. Pode conferir? (ex.: nome@gmail.com)", [{ id: "email:pular", titulo: "Prefiro não informar" }]), "email inválido");
    await s.from("pacientes").update({ email: v }).eq("id", pac.id);
    await s.from("auditoria").insert({ acao: "EMAIL_INFORMADO", tabela: "pacientes", registro_id: pac.id, dados: { origem: "agenda" } });
    await setEstado("acompanhamento", {});
    const agId = String(ctx.ag_id ?? "");
    if (agId) {
      const { data: a } = await s.from("agendamentos").select("*").eq("id", agId).maybeSingle();
      if (a && ["marcado", "confirmado"].includes(a.status)) {
        const { data: pr } = await s.from("profissionais").select("nome, conselho, registro, uf").eq("id", a.profissional_id).single();
        await emailConsulta(s, "confirmacao", a, { id: pac.id, nome: pac.nome, email: v }, pr);
      }
    }
    const t = `Anotado ✓ Enviei a confirmação para ${v}. Você recebe um lembrete na véspera e o link da sala minutos antes.`;
    return enviar(() => wa.texto(waId, t), t);
  }
  const atalhoConsulta = conv.estado !== "questionario" && /^(consulta|minha consulta|remarcar( consulta)?|agendar( consulta)?|marcar consulta|cancelar consulta|teleconsulta)\??$/i.test(textoLivre.trim()) ? "ag:minha" : null;
  const atalhoPlano = conv.estado !== "questionario" && /^(meu )?plano\??$/i.test(textoLivre.trim()) ? "m:plano" : null;
  const atalhoReceita = conv.estado !== "questionario" && textoLivre.length <= 120 && /\breceit(a|u[aá]rio)s?\b/i.test(textoLivre) && !/\?.*(posso|pode|devo)/i.test(textoLivre) ? "m:receita" : null;
  if ((idInterativo && /^(m|ag|ev|cont):/.test(idInterativo)) || atalhoPlano || atalhoConsulta || atalhoReceita) {
    const r = await tratarMenu({ s, pac, conv, waId, id: atalhoPlano ?? atalhoConsulta ?? atalhoReceita ?? idInterativo!, enviar, iniciarQuestionario });
    if (r !== NAO_TRATADO) return;
  }
  // Envio de exames e fotos (menu "Enviar exame ou foto" e botão após o check-in)
  const ANGULOS = ["frente", "lado", "costas"];
  const pedirArquivo = async (tipo: TipoArquivo, texto: string, angulo?: string) => {
    await setEstado("aguardando_arquivo", { arquivo_tipo: tipo, angulo: angulo ?? null, estado_anterior: conv.estado === "aguardando_arquivo" ? ctx.estado_anterior : conv.estado });
    return enviar(() => wa.botoes(waId, texto, [{ id: "arq:cancelar", titulo: "Agora não" }]), texto);
  };
  const voltarEstado = () => setEstado((ctx.estado_anterior as string) || "acompanhamento", {});
  if (idInterativo === "m:arquivos") {
    const t = "O que você quer enviar?";
    return enviar(() => wa.botoes(waId, t, [{ id: "arq:exame", titulo: "Resultado de exame" }, { id: "arq:balanca", titulo: "Foto da balança" }, { id: "arq:fotos", titulo: "Fotos de progresso" }]), t);
  }
  if (idInterativo === "arq:exame") return pedirArquivo("exame", "Envie a foto ou o PDF do resultado. Pode mandar mais de um, um de cada vez. O médico confere os valores antes de entrarem no seu prontuário.");
  if (idInterativo === "arq:balanca") return pedirArquivo("foto_balanca", "Suba na balança e envie uma foto do visor mostrando o número, de perto e sem reflexo. Isso confirma o peso do seu check-in.");
  if (idInterativo === "arq:fotos" || idInterativo === "fotos:sim" || idInterativo === "fotos:nao") {
    const { data: cons } = await s.from("consentimentos").select("aceito").eq("paciente_id", pac.id).eq("tipo", "fotos_progresso").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (idInterativo === "fotos:nao") {
      await s.from("consentimentos").insert({ paciente_id: pac.id, tipo: "fotos_progresso", versao_termo: "fotos-v1", aceito: false, canal: "whatsapp", evidencia: { wa_message_id: m.id } });
      return enviar(() => wa.texto(waId, "Tudo bem, sem fotos. Seu acompanhamento continua normalmente. Se mudar de ideia, é só voltar em *menu > Enviar exame ou foto*."), "fotos recusadas");
    }
    if (idInterativo === "fotos:sim") await s.from("consentimentos").insert({ paciente_id: pac.id, tipo: "fotos_progresso", versao_termo: "fotos-v1", aceito: true, canal: "whatsapp", evidencia: { wa_message_id: m.id } });
    else if (!cons?.aceito) {
      const t = "As fotos de progresso são *opcionais* e ajudam você e o médico a ver mudanças que a balança não mostra.\n\n• Ficam no seu prontuário, com acesso só da equipe que cuida de você.\n• *Não* são usadas em divulgação.\n• Você pode pedir para parar quando quiser.\n\nVocê autoriza guardar suas fotos de progresso?";
      return enviar(() => wa.botoes(waId, t, [{ id: "fotos:sim", titulo: "Autorizo" }, { id: "fotos:nao", titulo: "Não autorizo" }]), t);
    }
    return pedirArquivo("foto_progresso", "Vamos tirar 3 fotos, sempre do mesmo jeito para comparar depois:\n• roupa justa (top/short ou roupa íntima)\n• fundo liso, boa luz, celular na altura do umbigo, a uns 2 metros\n• corpo inteiro, braços soltos\n\n*Foto 1 de 3: de frente.*", "frente");
  }
  if (idInterativo === "arq:cancelar") { await voltarEstado(); return enviar(() => wa.texto(waId, "Combinado. Quando quiser enviar um arquivo, use *menu > Enviar exame ou foto*."), "arquivo cancelado"); }

  // Arquivo recebido: responde de forma honesta sobre o que aconteceu com ele
  if (midiaFalhou) {
    await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(8), descricao: "Paciente enviou um arquivo que não pôde ser salvo (falha no download da Meta). Pedir reenvio." });
    return enviar(() => wa.texto(waId, "Não consegui salvar o arquivo que você enviou. Pode tentar mandar de novo? Se continuar, a equipe vai te ajudar."), "falha arquivo");
  }
  if (arquivo && conv.estado === "questionario" && ctx.item_id === "remedios_lista") return responderQuestionario();
  if (arquivo) {
    if (arquivo.tipo === "foto_progresso") {
      const i = ANGULOS.indexOf(String(ctx.angulo ?? "frente"));
      if (i >= 0 && i < ANGULOS.length - 1) return pedirArquivo("foto_progresso", `Recebi! *Foto ${i + 2} de 3: ${ANGULOS[i + 1] === "lado" ? "de lado" : "de costas"}.*`, ANGULOS[i + 1]);
      await voltarEstado();
      return enviar(() => wa.texto(waId, "Pronto, suas 3 fotos foram guardadas no seu prontuário. Daqui a um mês eu te lembro de tirar as próximas para comparar."), "fotos ok");
    }
    if (arquivo.tipo === "foto_balanca") {
      await voltarEstado();
      const v = await verificarBalanca(s, arquivo);
      if (v.status === "diverge") await criarTarefa({ tipo: "retorno", prioridade: "normal", sla_ate: horasDepois(48), descricao: `Peso da foto da balança (${v.lido_kg} kg) diferente do informado (${v.informado_kg} kg).` });
      const msg = v.status === "confere" ? `Foto recebida: a balança mostra ${String(v.lido_kg).replace(".", ",")} kg, igual ao seu check-in. Peso confirmado ✓`
        : v.status === "diverge" ? `Foto recebida. Li ${String(v.lido_kg).replace(".", ",")} kg na balança, diferente do peso do check-in (${String(v.informado_kg).replace(".", ",")} kg). Vou considerar o da foto e avisar a equipe.`
        : v.status === "sem_peso_informado" ? "Foto recebida. Faça o check-in para registrarmos o peso junto com ela (digite *check-in*)."
        : v.status === "ilegivel" ? "Recebi a foto, mas não consegui ler o visor. Se puder, tire outra mais de perto e sem reflexo."
        : "Foto da balança recebida e guardada. A equipe confere o peso.";
      return enviar(() => wa.texto(waId, msg), msg);
    }
    if (arquivo.tipo === "exame") {
      const r = await extrairExames(s, arquivo).catch(() => ({ extraidos: 0, alertas: [] as string[] }));
      const alertas = (r as { alertas?: string[] }).alertas ?? [];
      await tarefaUnica(s, { paciente_id: pac.id, tipo: "retorno", prioridade: alertas.length ? "alta" : "normal", sla_ate: horasDepois(alertas.length ? 12 : 72), descricao: `Exame recebido: conferir ${r.extraidos ? `${r.extraidos} valor(es) extraído(s) pela IA` : "e lançar os valores"}.${alertas.length ? " Alertas: " + alertas.join("; ") : ""}` }, "Exame recebido");
      if (conv.estado === "aguardando_arquivo") await setEstado("aguardando_arquivo", ctx); // aceita mais de um laudo
      // Vários arquivos enviados de uma vez: só o primeiro do lote responde, depois de esperar os outros chegarem.
      const lote = await loteDeExames(s, pac.id, arquivo.id);
      if (!lote.responder) return;
      const n = lote.total;
      const txt = n > 1
        ? `Recebi ${n} exames e anexei ao seu prontuário. O médico vai conferir os resultados. Tem mais algum?`
        : "Exame recebido e anexado ao seu prontuário. O médico vai conferir os resultados. Tem mais algum?";
      return enviar(() => wa.botoes(waId, txt, [{ id: "arq:cancelar", titulo: n > 1 ? "Eram só esses" : "Era só esse" }]), `exame recebido (${n})`);
    }
    await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(24), descricao: "Paciente enviou um arquivo (foto/documento). Classificar no prontuário." });
    return enviar(() => wa.texto(waId, "Recebi seu arquivo e ele foi anexado ao seu prontuário. A equipe vai olhar. Se for um exame, use *menu > Enviar exame ou foto* da próxima vez, que ajuda a organizar."), "anexo");
  }

  // Coleta dos dados obrigatórios da receita (CPF, nascimento, endereço)
  if (idInterativo === "dados:iniciar" || conv.estado === "coleta_dados" || /^dados$/i.test(textoLivre.trim())) {
    // Sem indicação de medicação não há receita: não coleta dados "para a receita" (o pedido pode ter saído por engano)
    const modoAtual = conv.estado === "coleta_dados" ? (ctx.modo ?? "receita") : "receita";
    if (modoAtual === "receita" && ["nao_elegivel", "bloqueado"].includes(String(pac.etapa))) {
      await setEstado("aguardando_medico", {});
      await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(12),
        descricao: `Paciente ${pac.etapa === "bloqueado" ? "bloqueado" : "não elegível"} entrou no fluxo de dados da receita (pedido de dados enviado, sem receita). Coleta interrompida; esclarecer com o paciente. Mensagem: ${(textoLivre || idInterativo || "").slice(0, 120)}` });
      const t = `Encaminhei sua mensagem para a equipe clínica, que responde por aqui ${prazoEquipe()}. Se for algo urgente (dor forte, vômitos que não param, desmaio), procure o pronto-socorro ou ligue 192.`;
      return enviar(() => wa.texto(waId, t), "dados sem receita: equipe");
    }
    const r = await coletarDados(idInterativo === "dados:iniciar" || /^dados$/i.test(textoLivre.trim()));
    if (r !== NAO_TRATADO) return r;
  }

  // TCLE de uso fora da bula (faixa flexibilizada): aceite registrado com evidência
  if (idInterativo?.startsWith("tcle:aceito:")) {
    await s.from("consentimentos").insert({ paciente_id: pac.id, tipo: "uso_fora_da_bula", versao_termo: idInterativo.slice(12), aceito: true, canal: "whatsapp",
      evidencia: { wa_message_id: m.id, botao: exibido, em: new Date().toISOString() } });
    await criarTarefa({ tipo: "revisao_assincrona", prioridade: "normal", sla_ate: horasDepois(24), descricao: "Paciente aceitou o TCLE de uso fora da bula. Conferir as demais salvaguardas e seguir com a decisão." });
    return enviar(() => wa.texto(waId, "Obrigado. Seu aceite foi registrado no prontuário. O médico segue com a avaliação e te responde por aqui."), "tcle aceito");
  }
  if (idInterativo === "exames:pedido") {
    await criarTarefa({ tipo: "retorno", prioridade: "alta", sla_ate: horasDepois(24), descricao: "Paciente pediu o pedido de exames basais (glicemia/HbA1c, creatinina, TGO/TGP, perfil lipídico e Lp(a)): o médico emite o pedido e envia." });
    return enviar(() => wa.texto(waId, "Combinado! O médico vai emitir o pedido dos exames e enviar por aqui. Assim que fizer, é só mandar foto ou PDF dos resultados."), "pedido de exames");
  }
  if (idInterativo === "tcle:duvida") {
    await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(12), descricao: "Paciente tem dúvidas sobre o TCLE de uso fora da bula: o médico deve responder antes da receita." });
    return enviar(() => wa.texto(waId, "Sem problema. Vou pedir para o médico falar com você e tirar as dúvidas antes de qualquer decisão."), "tcle dúvida");
  }

  if (idInterativo?.startsWith("faq:ok:")) {
    await s.from("respostas_usos").insert({ resposta_id: idInterativo.slice(7), paciente_id: pac.id, canal: "bot", util: true });
    return enviar(() => wa.texto(waId, "Que bom que ajudou! Se precisar, digite *menu* ou *equipe*."), "faq útil");
  }

  // 4) Máquina de estados
  switch (conv.estado) {
    case "inicio":
    case "aguardando_site": {
      if (TRIAGEM_WHATSAPP) {
        const intro = `Olá! Aqui é a ${MARCA.nome}, ${MARCA.descricao}.\n\n${DT}.\n\nVou fazer a avaliação inicial com você por aqui. Leva poucos minutos.`;
        await enviar(() => wa.texto(waId, intro), intro);
        const msg = MSG_CONSENT();
        await setEstado("consent_canal", { respostas: {} });
        return enviar(() => wa.botoes(waId, msg, [{ id: "canal:s", titulo: "Autorizo os dois" }, { id: "canal:semia", titulo: "Só telessaúde" }, { id: "canal:n", titulo: "Não autorizo" }]), msg);
      }
      if (conv.estado === "aguardando_site") {
        const msg = `Ainda não recebi sua avaliação inicial. O link é ${LINK_AVALIACAO}. Se tiver alguma dúvida, posso chamar a equipe.`;
        return enviar(() => wa.botoes(waId, msg, [{ id: "humano", titulo: "Falar com a equipe" }]), msg);
      }
      // Entrada única é o questionário do site. Quem chega direto ao WhatsApp é direcionado para lá.
      const msg = `Olá! Aqui é a ${MARCA.nome}, ${MARCA.descricao}.\n\n${DT}.\n\nPara começar, responda a avaliação inicial (leva poucos minutos): ${LINK_AVALIACAO}\n\nDepois disso, seguimos o acompanhamento por aqui.`;
      await setEstado("aguardando_site");
      return enviar(() => wa.botoes(waId, msg, [{ id: "humano", titulo: "Falar com a equipe" }]), msg);
    }
    case "boas_vindas_site":
    case "consent_canal": {
      // Telessaúde exige consentimento livre e esclarecido (Lei 14.510/2022, art. 26-G, I); IA exige transparência (CFM 2.454/2026).
      const { data: cons } = await s.from("consentimentos").select("tipo").eq("paciente_id", pac.id).eq("aceito", true);
      const tem = new Set((cons ?? []).map((c: { tipo: string }) => c.tipo));
      const { data: recusas } = await s.from("consentimentos").select("tipo").eq("paciente_id", pac.id).eq("tipo", "uso_ia").eq("aceito", false).limit(1);
      if (recusas?.length) tem.add("uso_ia"); // recusou a IA: não pergunta de novo
      const falta = ["telessaude", "uso_ia"].filter((t) => !tem.has(t));
      if (falta.length && conv.estado === "consent_canal") {
        const semIA = idInterativo === "canal:semia" || /\b(sem (ia|intelig[eê]ncia)|s[oó] telessa[uú]de|s[oó] (com )?(a )?equipe|s[oó] humano)\b/i.test(textoLivre);
        const ok = semIA || idInterativo === "canal:s" || /^(sim|autorizo|aceito|ok|concordo|pode|claro|quero)\b/i.test(textoLivre.trim());
        // Recusa só quando é recusa de fato (botão ou "não"); texto solto ("oi", "bom dia", uma dúvida) repete a pergunta
        const recusa = idInterativo === "canal:n" || /^(n[aã]o|nao autorizo|n[aã]o aceito|recuso|n[aã]o quero)\b/i.test(textoLivre.trim());
        if (!ok && !recusa) {
          const msg = "Para seguir, preciso só desta autorização. Toque em uma das opções abaixo (se tiver dúvida, toque em \"Falar com a equipe\").\n\n" + MSG_CONSENT();
          return enviar(() => wa.botoes(waId, msg, [{ id: "canal:s", titulo: "Autorizo os dois" }, { id: "canal:semia", titulo: "Só telessaúde" }, { id: "canal:n", titulo: "Não autorizo" }]), "consentimento: repetir pergunta");
        }
        if (!ok) { await setEstado("sem_consentimento"); return enviar(() => wa.texto(waId, "Entendido. Sem a autorização de telessaúde não consigo seguir por aqui. Você tem direito ao atendimento presencial: responda \"equipe\" e combinamos."), "sem consentimento"); }
        // Recusa da IA é respeitada (Res. CFM 2.454/2026): telessaúde aceita, uso de IA registrado como recusado
        await s.from("consentimentos").insert(falta.map((tipo) => ({ paciente_id: pac.id, tipo, versao_termo: TERMO_VERSAO, aceito: !(semIA && tipo === "uso_ia"), evidencia: { wa_message_id: m.id } })));
        if (semIA) {
          await s.from("conversas").update({ sem_ia: true }).eq("id", conv.id);
          conv.sem_ia = true;
          await enviar(() => wa.texto(waId, "Combinado: seguimos sem inteligência artificial. As perguntas de segurança continuam automáticas (são fixas, sem IA) e toda dúvida que você escrever vai direto para a equipe."), "sem IA");
        }
      } else if (falta.length) {
        const msg = MSG_CONSENT();
        await setEstado("consent_canal");
        return enviar(() => wa.botoes(waId, msg, [{ id: "canal:s", titulo: "Autorizo os dois" }, { id: "canal:semia", titulo: "Só telessaúde" }, { id: "canal:n", titulo: "Não autorizo" }]), msg);
      }
      const respostas = ctx.respostas ?? {};
      const faltam = itensFaltantes(QUESTIONARIOS.triagem_inicial, respostas);
      if (!faltam.length) {
        const reg = await registrarAvaliacaoInicial(s, pac.id, ctx.resposta_id!, respostas);
        await setEstado("aguardando_medico", {});
        return enviar(() => wa.texto(waId, reg.msg), reg.msg);
      }
      return iniciarQuestionario("triagem_inicial", (Object.keys(respostas).length ? "Recebemos sua avaliação do site, obrigado! Faltam algumas perguntas de segurança que o médico precisa antes de revisar." : "Obrigado! Vamos começar."), respostas, ctx.resposta_id);
    }
    case "sem_consentimento": {
      await setEstado("boas_vindas_site");
      return enviar(() => wa.texto(waId, "Se quiser retomar, responda \"continuar\"."), "retomar");
    }
    case "questionario":
      return responderQuestionario();
    case "questionario_pausado": {
      const t = "Sua avaliação está pausada, com as respostas salvas. Quer continuar agora?";
      return enviar(() => wa.botoes(waId, t, [{ id: "q:continuar", titulo: "Continuar agora" }, { id: "humano", titulo: "Falar com a equipe" }]), "lembrete: questionário pausado");
    }
    default:
      return textoLivreForaDeQuestionario();
  }

  // ---------- helpers que usam o escopo da mensagem ----------
  /** Fim da triagem: mensagem com a rota e, se o paciente disse que tem exames à mão, já pede o arquivo. */
  async function fecharTriagem(msgFinal: string, exames?: string) {
    if (exames === "envio_agora") {
      await enviar(() => wa.texto(waId, msgFinal), msgFinal);
      const t = "Para adiantar: mande a foto ou o PDF dos seus exames (glicemia ou hemoglobina glicada, colesterol, rins e fígado). Um arquivo por mensagem.";
      await setEstado("aguardando_arquivo", { arquivo_tipo: "exame", angulo: null, estado_anterior: "aguardando_medico" });
      return enviar(() => wa.botoes(waId, t, [{ id: "arq:cancelar", titulo: "Mando depois" }]), t);
    }
    await setEstado("aguardando_medico", {});
    return enviar(() => wa.texto(waId, msgFinal), msgFinal);
  }
  /** Progresso discreto: tempo restante a cada 5 respostas (~12 s por pergunta). */
  function progresso(qid: string, idx: number, respostas: Record<string, unknown>, n: number) {
    if (!n || n % 5 !== 0) return "";
    const q = QUESTIONARIOS[qid];
    const rest = q.itens.slice(idx).filter((i) => condicaoOk(i, respostas) && !respondido(i, respostas)).length;
    const min = Math.max(1, Math.round((rest * 12) / 60));
    return rest <= 2 ? "Quase lá!" : `Faltam cerca de ${min} min`;
  }
  async function iniciarQuestionario(qid: string, intro?: string, prefill: Record<string, unknown> = {}, respostaId?: string) {
    const q = QUESTIONARIOS[qid];
    let rid = respostaId;
    if (qid === "complemento_perfil" && !Object.keys(prefill).length) {
      // parte das respostas da avaliação inicial (sexo, idade, doenças): pula o que já foi respondido e acerta as condições
      const { data: tri } = await s.from("respostas_questionario").select("respostas").eq("paciente_id", pac.id).eq("questionario_id", "triagem_inicial").order("iniciado_em", { ascending: false }).limit(1).maybeSingle();
      prefill = { ...((tri?.respostas as Record<string, unknown>) ?? {}) };
    }
    if (qid === "triagem_inicial") {
      // Identificação já conhecida (site, cadastro anterior) não é perguntada de novo
      const { data: pId } = await s.from("pacientes").select("nome, data_nascimento, cep").eq("id", pac.id).maybeSingle();
      const nomeOk = lerNome(String(pId?.nome ?? ""));
      prefill = { ...prefill };
      if (nomeOk && prefill.nome_completo === undefined) prefill.nome_completo = nomeOk;
      if (pId?.cep && prefill.cep === undefined) prefill.cep = String(pId.cep).replace(/\D/g, "");
      if (pId?.data_nascimento && prefill.data_nascimento === undefined) { prefill.data_nascimento = pId.data_nascimento; prefill.idade = idadeEm(String(pId.data_nascimento)); }
      if (rid && Object.keys(prefill).length) await s.from("respostas_questionario").update({ respostas: prefill }).eq("id", rid);
    }
    if (!rid) {
      // Garante a versão do questionário no banco (a FK travou pacientes novos quando o código subiu de versão)
      await s.from("questionarios").upsert({ id: q.id, versao: q.versao, dominio: q.dominio, titulo: q.titulo, definicao: q }, { onConflict: "id,versao", ignoreDuplicates: true });
      const { data: resp } = await s.from("respostas_questionario").insert({ paciente_id: pac.id, questionario_id: q.id, questionario_versao: q.versao, respostas: prefill }).select().single();
      rid = resp.id;
    }
    const novo: Ctx = { qid, idx: proximoItem(q, -1, prefill), resposta_id: rid, respostas: prefill, tentativas: 0, n: 0 };
    if (novo.idx === -1) return concluirQuestionario(qid, prefill, rid);
    novo.item_id = q.itens[novo.idx!].id;
    await setEstado("questionario", novo);
    if (qid === "triagem_inicial") await s.from("pacientes").update({ etapa: "triagem" }).eq("id", pac.id);
    const total = q.itens.filter((i) => condicaoOk(i, prefill) && !respondido(i, prefill)).length;
    const dur = Math.max(1, Math.round((total * 12) / 60));
    const introT = intro ? `${intro} Leva cerca de ${dur} min.` : "";
    if (introT) await enviar(() => wa.texto(waId, introT), introT);
    const item = q.itens[novo.idx!];
    return enviar(() => wa.perguntar(waId, item, ""), item.texto);
  }

  async function responderQuestionario() {
    const q = QUESTIONARIOS[ctx.qid!];
    // A pergunta é localizada pelo id, não pela posição: uma versão nova do questionário não desalinha quem está no meio.
    let idx = ctx.item_id ? q.itens.findIndex((i) => i.id === ctx.item_id) : ctx.idx!;
    if (idx < 0 || !q.itens[idx] || (!ctx.item_id && q.versao >= 4 && ctx.qid === "triagem_inicial")) {
      const resp0 = { ...(ctx.respostas ?? {}) };
      const prox0 = proximoItem(q, -1, resp0);
      if (prox0 < 0) return concluirQuestionario(q.id, resp0);
      await setEstado("questionario", { ...ctx, idx: prox0, item_id: q.itens[prox0].id, respostas: resp0, tentativas: 0 });
      const aviso = "Atualizamos o questionário para ficar mais curto. O que você já respondeu está salvo; seguimos daqui.";
      return enviar(() => wa.perguntar(waId, { ...q.itens[prox0], intro: aviso }, ""), q.itens[prox0].texto);
    }
    ctx.idx = idx;
    const item = q.itens[idx];
    let valor: unknown;
    if (idInterativo?.startsWith(`q:${item.id}:`)) {
      const opId = idInterativo.split(":")[2];
      valor = item.opcoes?.find((o) => o.id === opId)?.valor;
    } else if (arquivo && item.id === "remedios_lista") {
      valor = "Foto enviada (ver arquivos do prontuário)";
    } else if (textoLivre) {
      valor = interpretar(item, textoLivre);
      if (valor === undefined && !item.formato && LLM_ATIVO && !conv.sem_ia) {
        const r = await interpretarResposta(item, textoLivre);
        await s.from("interacoes_ia").insert({ conversa_id: conv.id, finalidade: "interpretar_resposta", modelo: MODELO, entrada: textoLivre.slice(0, 500), saida: { item: item.id, valor: r.valor, bruto: r.bruto } });
        if (r.valor !== null && r.valor !== undefined) valor = r.valor;
      }
    }
    if (valor === undefined) {
      const tent = (ctx.tentativas ?? 0) + 1;
      await setEstado("questionario", { ...ctx, tentativas: tent });
      if (tent >= 3) {
        await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(4), descricao: `Dificuldade no item ${item.id} do ${q.id}` });
        return enviar(() => wa.botoes(waId, "Parece que essa pergunta ficou confusa. Quer ajuda de alguém da equipe?", [{ id: "humano", titulo: "Falar com a equipe" }]), "oferta humano");
      }
      const dica = item.formato === "nome" ? "Preciso do nome e sobrenome, sem números." : item.formato === "data" ? "Escreva a data assim: 19/12/1990." : item.tipo === "texto" ? "Responda em poucas palavras." : item.tipo === "numero" ? `Responda só com o número${item.unidade ? ` em ${item.unidade}` : ""}.` : item.tipo === "multipla" ? "Responda com os números separados por vírgula." : "Toque em uma das opções.";
      return enviar(() => wa.perguntar(waId, item, dica), `reforço ${item.id}`);
    }

    // Maior peso da vida abaixo do peso de hoje: confirma uma vez; se repetir abaixo, fica o peso de hoje (é o maior conhecido)
    const pesoHoje = Number(ctx.respostas?.peso_kg);
    if (item.campo === "peso_max_vida_kg" && typeof valor === "number" && pesoHoje > 0 && valor < pesoHoje * 0.98) {
      if (!ctx.conf_peso_max) {
        await setEstado("questionario", { ...ctx, conf_peso_max: true });
        const kg = (n: number) => String(n).replace(".", ",");
        const t = `Esse valor (${kg(valor)} kg) é menor que o seu peso de hoje (${kg(pesoHoje)} kg). Qual foi o maior peso da sua vida? Se o maior é o de hoje, responda ${kg(pesoHoje)}.`;
        return enviar(() => wa.texto(waId, t), "confirma peso máximo");
      }
      valor = pesoHoje;
    }
    const respostas = { ...(ctx.respostas ?? {}) };
    registrarResposta(item, respostas, valor);
    ctx.conf_peso_max = false;
    if (item.campo === "nome_completo" && typeof valor === "string") await s.from("pacientes").update({ nome: valor }).eq("id", pac.id);
    if (item.campo === "data_nascimento" && typeof valor === "string") await s.from("pacientes").update({ data_nascimento: valor }).eq("id", pac.id);
    if (item.campo === "cep" && typeof valor === "string") {
      // CEP no início: cidade/UF para o cadastro e aviso honesto se a entrega ainda não chega lá (o atendimento segue)
      const e = await buscarCEP(valor).catch(() => null);
      const upd: Record<string, unknown> = { cep: e?.cep ?? normalizarCEP(valor) };
      if (e) Object.assign(upd, { logradouro: e.logradouro || null, bairro: e.bairro || null, cidade: e.cidade, uf: e.uf, endereco_validado: true });
      const ok = await verificarCobertura(s, valor, e?.uf ?? null);
      Object.assign(upd, ok ? { fora_cobertura: false, aviso_entrega_desde: null } : { fora_cobertura: true, aviso_entrega_desde: new Date().toISOString() });
      await s.from("pacientes").update(upd).eq("id", pac.id);
      if (!ok) { const t = mensagemForaCobertura(e?.cidade ?? null, e?.uf ?? null); await enviar(() => wa.texto(waId, t), "aviso fora da cobertura"); }
    }
    if (item.campo === "info_adicional" && ALERTA_RELATO.test(String(valor ?? ""))) {
      await criarTarefa({ tipo: "urgencia", prioridade: "urgente", sla_ate: horasDepois(1), descricao: `Relato livre com sinal de alerta na avaliação inicial: "${String(valor).slice(0, 300)}". Contato humano prioritário.` });
      const alerta = "Obrigado por contar. Uma pessoa da equipe vai olhar isso com prioridade. Se estiver acontecendo agora (dor no peito, falta de ar, desmaio ou sangramento), ligue 192 ou vá a um pronto-socorro. Se pensar em se machucar, ligue 188 (CVV, 24 horas).";
      await enviar(() => wa.texto(waId, alerta), alerta);
    }
    if (item.campo === "phq9.8" && typeof valor === "number" && valor >= 1) {
      const { data: ja } = await s.from("tarefas").select("id").eq("paciente_id", pac.id).eq("tipo", "urgencia").in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle();
      if (!ja) await criarTarefa({ tipo: "urgencia", prioridade: "urgente", sla_ate: horasDepois(1), descricao: `PHQ-9 item 9 = ${valor} na avaliação inicial (pensamentos de se ferir): contato humano imediato.` });
      const apoio = "Obrigado por contar isso. Você não está sozinho(a): alguém da equipe vai falar com você ainda hoje. Se sentir que pode se machucar agora, ligue 188 (CVV, 24 horas, gratuito) ou 192 (SAMU), ou vá a um pronto-socorro.";
      await enviar(() => wa.texto(waId, apoio), apoio);
    }
    await s.from("respostas_questionario").update({ respostas }).eq("id", ctx.resposta_id);
    const prox = proximoItem(q, ctx.idx!, respostas);
    if (prox >= 0) {
      const n = (ctx.n ?? 0) + 1;
      await setEstado("questionario", { ...ctx, idx: prox, item_id: q.itens[prox].id, respostas, tentativas: 0, n });
      return enviar(() => wa.perguntar(waId, q.itens[prox], progresso(q.id, prox, respostas, n)), q.itens[prox].texto);
    }
    return concluirQuestionario(q.id, respostas);
  }

  async function concluirQuestionario(qid: string, respostas: Record<string, unknown>, respostaId = ctx.resposta_id) {
    await s.from("respostas_questionario").update({ status: "concluido", concluido_em: new Date().toISOString() }).eq("id", respostaId);

    if (qid === "triagem_inicial") {
      const reg = await registrarAvaliacaoInicial(s, pac.id, respostaId!, respostas);
      await popularHistorico(s, pac.id, respostas).catch((e) => console.error("historico", e));
      if (respostas.tabagismo) await s.from("pacientes").update({ tabagismo: respostas.tabagismo }).eq("id", pac.id);
      const exames = respostas.exames_recentes as string | undefined;
      const { data: pAtual } = await s.from("pacientes").select("*").eq("id", pac.id).single();
      const faltaCad = !pAtual?.cidade || faltantes(pAtual).some((f) => ["nome", "data_nascimento"].includes(f.campo));
      // Urgência (ex.: ideação) e bloqueio absoluto: a mensagem sai já, sem pedir cadastro nem exames antes
      if (["urgencia", "bloqueado", "nao_elegivel"].includes(reg.resultado.rota)) {
        await setEstado("aguardando_medico", {});
        return enviar(() => wa.texto(waId, reg.msg), reg.msg);
      }
      if (faltaCad) {
        const t = "Obrigado! Para concluir, preciso de 3 dados de cadastro.";
        await enviar(() => wa.texto(waId, t), t);
        return coletarDados(true, "cadastro", { msg_final: reg.msg, exames });
      }
      return fecharTriagem(reg.msg, exames);
    }

    if (qid === "complemento_perfil") {
      // Junta à avaliação inicial (o plano e o histórico leem de lá) e abre tarefa só para o que pede ação
      const { data: tri } = await s.from("respostas_questionario").select("id, respostas").eq("paciente_id", pac.id).eq("questionario_id", "triagem_inicial").order("iniciado_em", { ascending: false }).limit(1).maybeSingle();
      const junto = { ...((tri?.respostas as Record<string, unknown>) ?? {}), ...respostas };
      if (tri) await s.from("respostas_questionario").update({ respostas: junto }).eq("id", tri.id);
      await popularHistorico(s, pac.id, junto).catch((e) => console.error("historico", e));
      if (respostas.tabagismo) await s.from("pacientes").update({ tabagismo: respostas.tabagismo }).eq("id", pac.id);
      if (respostas.cintura_cm) await s.from("medidas").insert({ paciente_id: pac.id, tipo: "cintura", valor: respostas.cintura_cm, unidade: "cm" });
      const sb = ((respostas.stopbang as boolean[]) ?? []).filter(Boolean).length;
      const sarc = ((respostas.sarcf as number[]) ?? []).reduce((a, b) => a + (Number(b) || 0), 0);
      if (sb >= 2) await criarTarefa({ tipo: "retorno", dominio: "medico", prioridade: "normal", sla_ate: horasDepois(72), descricao: `Complemento do perfil: ${sb} de 3 sinais de apneia do sono (ronco alto, sonolência, pausas). Avaliar STOP-Bang completo.` });
      if (sarc >= 4) await criarTarefa({ tipo: "educacao_fisica", dominio: "fisico", prioridade: "normal", sla_ate: horasDepois(72), descricao: `Complemento do perfil: SARC-F = ${sarc} (≥ 4, risco de sarcopenia; ABESO R28). Avaliar força e plano de treino.` });
      await setEstado("acompanhamento", {});
      const t = "Pronto, obrigado! Isso ajuda a equipe a montar um plano do seu jeito. Se quiser, digite *menu* para ver as opções.";
      return enviar(() => wa.botoes(waId, t, [{ id: "menu", titulo: "Menu" }]), t);
    }
    if (qid === "rastreio_bem_estar") {
      const ra = avaliarRastreio(respostas);
      await s.from("respostas_questionario").update({ escores: ra.escores }).eq("id", respostaId);
      for (const a of ra.acoes) {
        const { data: ja } = await s.from("tarefas").select("id, descricao").eq("paciente_id", pac.id).eq("tipo", a.tipo).in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle();
        if (ja) await s.from("tarefas").update({ descricao: `${ja.descricao}\n+ ${a.descricao}`.slice(0, 2000) }).eq("id", ja.id);
        else await criarTarefa({ tipo: a.tipo, dominio: a.tipo === "saude_mental" ? "mental" : a.tipo === "educacao_fisica" ? "fisico" : "medico", prioridade: a.prioridade, sla_ate: horasDepois(a.horas), descricao: a.descricao });
      }
      await setEstado("acompanhamento", {});
      const t = ra.acoes.some((a) => a.tipo === "saude_mental")
        ? "Obrigado por responder com sinceridade. Alguém da equipe vai conversar com você por aqui nos próximos dias. Se em algum momento não se sentir seguro(a), ligue 188 (CVV, 24 h) ou 192."
        : "Obrigado! Suas respostas ajudam a equipe a cuidar de você. Continue contando como está nos check-ins.";
      return enviar(() => wa.texto(waId, t), t);
    }
    if (qid === "reavaliacao_trimestral") {
      const phq2 = ((respostas.phq9 as number[]) ?? []).slice(0, 2).reduce((a, b) => a + (Number(b) || 0), 0);
      const sat = Number(respostas.satisfacao_0_10 ?? 10);
      if (phq2 >= 3 || sat <= 6) await criarTarefa({ paciente_id: pac.id, tipo: "retorno", dominio: phq2 >= 3 ? "mental" : "enfermagem", prioridade: "normal", sla_ate: horasDepois(48),
        descricao: `Reavaliação trimestral: ${phq2 >= 3 ? `PHQ-2 = ${phq2} (rastreio positivo)` : ""}${phq2 >= 3 && sat <= 6 ? "; " : ""}${sat <= 6 ? `satisfação ${sat}/10` : ""}. Revisar o plano de cuidado.` });
      else await criarTarefa({ paciente_id: pac.id, tipo: "retorno", dominio: "enfermagem", prioridade: "baixa", sla_ate: horasDepois(120), descricao: "Reavaliação trimestral respondida: atualizar o plano de cuidado ao estágio de mudança." });
      await setEstado("acompanhamento", {});
      const t = "Obrigado! Suas respostas ajudam a equipe a ajustar o seu plano. Se algo mudar, você recebe a versão nova por aqui.";
      return enviar(() => wa.texto(waId, t), t);
    }
    if (qid === "seguimento_semanal") {
      const { data: prim } = await s.from("medidas").select("valor").eq("paciente_id", pac.id).eq("tipo", "peso").order("medido_em").limit(1).maybeSingle();
      await s.from("medidas").insert({ paciente_id: pac.id, tipo: "peso", valor: respostas.peso_kg, unidade: "kg" });
      if (respostas.humor_0_10 != null) await s.from("medidas").insert({ paciente_id: pac.id, tipo: "humor", valor: respostas.humor_0_10 });
      const inicio = pac.data_inicio_tratamento ? new Date(pac.data_inicio_tratamento) : new Date();
      const semanas = Math.max(1, Math.round((Date.now() - inicio.getTime()) / (7 * 86400000)));
      const { count: doses } = await s.from("doses").select("id", { count: "exact", head: true }).eq("paciente_id", pac.id);
      if (respostas.dose_aplicada) await s.from("doses").insert({ paciente_id: pac.id, dose_mg: 0, fonte: "checkin" }); // dose exata vem da receita vigente
      // série de peso: menor peso (nadir) e ritmo das últimas ~4 semanas
      const { data: serie } = await s.from("medidas").select("valor, medido_em").eq("paciente_id", pac.id).eq("tipo", "peso").order("medido_em");
      const atual = Number(respostas.peso_kg);
      const nadir = Math.min(...(serie ?? []).map((m) => Number(m.valor)));
      const reganho = (serie?.length ?? 0) > 2 && nadir > 0 ? Math.round(((atual - nadir) / nadir) * 1000) / 10 : 0;
      const ref = [...(serie ?? [])].reverse().find((m) => Date.now() - new Date(m.medido_em).getTime() >= 21 * 86400000);
      const semRef = ref ? (Date.now() - new Date(ref.medido_em).getTime()) / (7 * 86400000) : 0;
      const ritmo = ref && semRef > 0 ? Math.round((((Number(ref.valor) - atual) / Number(ref.valor)) * 100 / semRef) * 10) / 10 : undefined;
      // sintomas gastrointestinais nas 2 semanas anteriores (para persistência)
      const { data: evAnt } = await s.from("eventos_adversos").select("codigo, created_at").eq("paciente_id", pac.id).gte("created_at", new Date(Date.now() - 20 * 86400000).toISOString()).in("codigo", SINTOMAS_GI);
      const semanasAnt = new Set((evAnt ?? []).map((e) => Math.floor((Date.now() - new Date(e.created_at).getTime()) / (7 * 86400000)))).size;
      const eventosAgora = (respostas.eventos as string[]) ?? [];
      const giAgora = eventosAgora.some((e) => SINTOMAS_GI.includes(e));
      const intensidade = respostas.intensidade_sintomas as 1 | 2 | 3 | undefined;
      const ultimaPres = pac.ultima_presencial_em ? Math.round((Date.now() - new Date(pac.ultima_presencial_em).getTime()) / 86400000) : null;
      const rr = avaliarRetorno({
        peso_inicial_kg: Number(prim?.valor ?? respostas.peso_kg), peso_atual_kg: Number(respostas.peso_kg),
        semanas_tratamento: semanas, semanas_na_dose_eficaz: Math.max(0, semanas - 16), // aproximação até integrar a receita
        doses_previstas: semanas, doses_aplicadas: (doses ?? 0) + (respostas.dose_aplicada ? 1 : 0),
        eventos: eventosAgora, dias_desde_ultima_presencial: ultimaPres,
        reganho_pct_nadir: reganho, perda_semanal_pct_ultimas_4s: ritmo, intensidade_sintomas: intensidade,
        semanas_com_sintoma_gi: giAgora ? semanasAnt + 1 : 0, em_pausa: pac.etapa === "pausado",
        faixa_flexibilizada: !!pac.faixa_flexibilizada, exige_presencial_periodica: !!pac.exige_presencial_periodica,
      });
      for (const e of (respostas.eventos as string[]) ?? []) {
        const ev = EVENTOS[e]; if (!ev) continue;
        const grav = ev.gravidade === "leve" && intensidade === 3 ? "moderado" : ev.gravidade;
        await s.from("eventos_adversos").insert({ paciente_id: pac.id, codigo: e, gravidade: grav, conduta: ev.conduta, intensidade: intensidade ?? null, notificar_vigimed: ["grave", "sinal_alerta"].includes(ev.gravidade) });
      }
      await s.from("seguimentos").update({ status: "respondido", respondido_em: new Date().toISOString() }).eq("paciente_id", pac.id).eq("tipo", "checkin_semanal").eq("status", "enviado");
      await s.from("engajamento").insert({ paciente_id: pac.id, evento: "checkin_respondido", pontos: 10, metadata: { perda_pct: rr.perda_pct } });
      if (rr.rota !== "seguimento_automatico") {
        const pr = rr.acoes.reduce((p, a) => (["urgente", "alta", "normal", "baixa"].indexOf(a.prioridade) < ["urgente", "alta", "normal", "baixa"].indexOf(p) ? a.prioridade : p), "baixa" as string);
        await criarTarefa({ tipo: rr.rota === "urgencia" ? "urgencia" : "retorno", prioridade: pr, sla_ate: horasDepois(pr === "urgente" ? 0.25 : pr === "alta" ? 12 : 48), descricao: rr.acoes.map((a) => `${a.codigo}: ${a.descricao}`).join("\n") });
      }
      // parecer de seguimento (motor por bula/diretriz): vira tarefa do médico quando sugere mudar a conduta
      try {
        const par = await gerarParecer(s, pac.id, { ia: false });
        if (rr.rota === "seguimento_automatico" && !["manter_degrau", "manter_dose_eficaz"].includes(par.conduta_sugerida)) {
          const t = await criarTarefa({ tipo: "retorno", prioridade: par.prioridade === "baixa" ? "normal" : par.prioridade, sla_ate: horasDepois(par.prioridade === "urgente" ? 0.25 : par.prioridade === "alta" ? 12 : 48), descricao: `Parecer de seguimento: ${par.motor.conduta_texto}` });
          const tid = t.data?.id;
          if (tid) await s.from("pareceres").update({ tarefa_id: tid }).eq("id", par.id);
        }
      } catch (e) { console.error("parecer", e); }
      await setEstado("acompanhamento", {});
      const msg = rr.rota === "urgencia"
        ? "Obrigado. O que você relatou precisa de avaliação agora: não aplique a próxima dose e aguarde o contato da equipe, que já foi acionada. Se piorar, procure o pronto-socorro ou ligue 192."
        : `Check-in registrado! ${rr.perda_pct > 0 ? `Você já reduziu ${rr.perda_pct}% do peso inicial. ` : ""}${rr.acoes.some((a) => a.codigo.startsWith("EA_")) ? "A equipe vai olhar os sintomas que você relatou. " : ""}Lembre: proteína em todas as refeições e treino de força 2 a 3 vezes por semana ajudam a preservar a massa muscular.\n\nSe puder, envie uma foto do visor da balança para confirmar o peso.`;
      if (rr.rota === "urgencia") return enviar(() => wa.texto(waId, msg), msg);
      return enviar(() => wa.botoes(waId, msg, [{ id: "arq:balanca", titulo: "Foto da balança" }, { id: "menu", titulo: "Menu" }]), msg);
    }
  }

  async function textoLivreForaDeQuestionario() {
    if (/^(check-?in|checkin)$/i.test(textoLivre) || idInterativo === "checkin") {
      if (!podeAbrir("m:checkin", pac.etapa)) { const r = await tratarMenu({ s, pac, conv, waId, id: "m:checkin", enviar, iniciarQuestionario }); if (r !== NAO_TRATADO) return; }
      return iniciarQuestionario("seguimento_semanal");
    }
  if (idInterativo === "reav") return iniciarQuestionario("reavaliacao_trimestral");
  if (idInterativo === "rastreio") return iniciarQuestionario("rastreio_bem_estar");

    if (/presencial/i.test(textoLivre)) {
      await criarTarefa({ tipo: "presencial", prioridade: "normal", sla_ate: horasDepois(24), descricao: `Paciente pediu atendimento presencial (Lei 14.510/2022, art. 26-A, III): "${textoLivre.slice(0, 200)}"` });
      return enviar(() => wa.texto(waId, "Claro. Você tem direito ao atendimento presencial sempre que pedir. A equipe vai te enviar as opções por aqui."), "presencial");
    }
    if (!textoLivre && ["audio", "video"].includes(m.type)) return enviar(() => wa.texto(waId, "Ainda não consigo receber áudio ou vídeo por aqui. Pode escrever? Se preferir, digite *equipe*."), "audio/video");
    // Confirmações e agradecimentos não viram tarefa para a equipe
    if (/^\s*(ok(ay|ey)?|t[aá]( bom)?|beleza|blz|certo|combinado|entendi|entendido|obrigad[oa]|obg|valeu|vlw|perfeito|show|top|fico no aguardo|aguardo|no aguardo|tudo bem|👍|🙏|😊|✅)[\s!.,]*(obrigad[oa]|valeu)?[\s!.]*$/i.test(textoLivre)) {
      const t = pac.etapa === "aguardando_medico" || conv.estado === "aguardando_medico"
        ? "Combinado! O médico revisa sua avaliação e responde por aqui. Se surgir alguma dúvida, é só escrever."
        : "Por nada! Se precisar, digite *menu* ou *equipe*.";
      return enviar(() => wa.texto(waId, t), t);
    }
    // "E aí, como está?" — status do próprio caso, direto do banco (sem IA)
    if (idInterativo === "status" || /(pendente|pend[eê]ncia|falta(ndo)?|status|andamento|novidade|pr[oó]ximo passo|como (est[aá]|anda) (meu|minha|o meu|a minha)|quando (vou|vai|terei|recebo).*(retorno|resposta|receita)|j[aá] (foi|teve) (avaliad|respost))/i.test(textoLivre)) {
      const [{ data: tarefas }, { data: av }, { count: nExames }] = await Promise.all([
        s.from("tarefas").select("tipo, sla_ate, created_at").eq("paciente_id", pac.id).in("status", ["aberta", "em_andamento"]).in("tipo", ["revisao_assincrona", "teleconsulta"]).order("created_at", { ascending: false }),
        s.from("avaliacoes").select("salvaguardas_bloqueantes, revisada_em, created_at").eq("paciente_id", pac.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
        s.from("arquivos").select("id", { count: "exact", head: true }).eq("paciente_id", pac.id).eq("tipo", "exame"),
      ]);
      const fmt = (d: string) => new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      const linhas: string[] = [];
      const t = tarefas?.[0];
      if (t?.tipo === "teleconsulta") linhas.push("Seu próximo passo é a consulta por vídeo. A equipe envia as opções de horário por aqui.");
      else if (t) {
        // Prazo público: análise em até 48 h a partir do envio da avaliação (o mesmo da landing). O SLA interno da tarefa não é exposto.
        const desde = av?.created_at && !av?.revisada_em ? av.created_at : t.created_at;
        const limite = new Date(new Date(desde).getTime() + PRAZO_ANALISE_H * 3600_000);
        const dia = limite.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
        if (Date.now() <= limite.getTime()) linhas.push(`Recebemos sua avaliação em ${fmt(desde)} e ela está com a equipe médica. A análise sai em até 48 horas, ou seja, até ${dia}. Avisamos por aqui assim que houver retorno.`);
        else {
          linhas.push(`Sua avaliação, recebida em ${fmt(desde)}, está levando mais do que as 48 horas previstas. Desculpe a demora: já avisei a equipe, que responde por aqui ${prazoEquipe()}.`);
          const { data: jaAvisou } = await s.from("tarefas").select("id").eq("paciente_id", pac.id).eq("tipo", "escalonamento_conversa").in("status", ["aberta", "em_andamento"]).ilike("descricao", "Prazo de 48 h%").limit(1).maybeSingle();
          if (!jaAvisou) await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: "Prazo de 48 h da análise vencido e o paciente perguntou o andamento. Priorizar a revisão." });
        }
        if (nExames) linhas.push(nExames === 1 ? "O exame que você enviou já está anexado e o médico confere junto." : `Os ${nExames} exames que você enviou já estão anexados e o médico confere junto.`);
      }
      else if (av?.revisada_em) linhas.push("Sua avaliação já foi revisada pelo médico. Se ainda não recebeu o retorno, a equipe fala com você por aqui em breve.");
      else linhas.push("Não encontrei nenhuma etapa pendente com a equipe agora.");
      const sg = (av?.salvaguardas_bloqueantes ?? []) as string[];
      if (sg.includes("exames_antes_da_receita") && !nExames) linhas.push("Do seu lado, falta enviar os exames de sangue (glicemia ou hemoglobina glicada, colesterol, rins e fígado). Pode mandar foto ou PDF aqui.");
      const msg = linhas.join("\n\n");
      return enviar(() => wa.botoes(waId, msg, [{ id: "humano", titulo: "Falar com a equipe" }]), `status: ${msg}`);
    }
    if (!textoLivre) return enviar(() => wa.lista(waId, MENU.texto, "Abrir menu", menuDaFase(pac.etapa)), "menu");
    // FAQ aprovada pela direção técnica (determinística, antes da IA)
    const faqs = paraCanal(await faqsAprovadas(s), pac.canal ?? CANAL_DIRETO);
    const hit = buscarFAQ(textoLivre, faqs);
    if (hit) {
      await s.from("respostas_usos").insert({ resposta_id: hit.id, paciente_id: pac.id, canal: "bot" });
      if (hit.canal === "equipe" || hit.clinico) await criarTarefa({ tipo: hit.categoria === "Sintomas e efeitos" ? "evento_adverso" : "escalonamento_conversa", prioridade: hit.canal === "equipe" ? "alta" : "normal", sla_ate: horasDepois(hit.canal === "equipe" ? 4 : 24), descricao: `FAQ "${hit.titulo}" enviada; mensagem: "${textoLivre.slice(0, 200)}"${hit.canal === "equipe" ? " — exige contato da equipe" : " — registro para acompanhamento"}` });
      await proporSaida(s, { paciente_id: pac.id, conversa_id: conv.id, agente: "biblioteca", categoria: "conteudo_biblioteca", entrada: textoLivre, proposta: hit.texto });
      return enviar(() => wa.botoes(waId, hit.texto, [{ id: `faq:ok:${hit.id}`, titulo: "Ajudou" }, { id: "humano", titulo: "Falar com a equipe" }]), hit.texto, "ia");
    }
    // Recusou a IA: dúvida livre vai direto para a equipe, sem classificar com IA
    if (conv.sem_ia) {
      const { data: aberta } = await s.from("tarefas").select("id").eq("paciente_id", pac.id).eq("tipo", "escalonamento_conversa").in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle();
      if (!aberta) await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(8), descricao: `Paciente sem IA: "${textoLivre.slice(0, 200)}"` });
      await setEstado(conv.estado, ctx, { modo: "humano" });
      const msg = `Recebi sua mensagem e passei para a equipe, que responde por aqui ${prazoEquipe()}. Se for urgente, procure o pronto-socorro ou ligue 192.`;
      return enviar(() => wa.texto(waId, msg), msg);
    }
    const resumo = `etapa=${pac.etapa}`;
    const c = await classificar(textoLivre, resumo, faqParaIA(faqs));
    await s.from("interacoes_ia").insert({ conversa_id: conv.id, finalidade: "classificar_intencao", modelo: MODELO, entrada: textoLivre.slice(0, 500), saida: c });

    // Orquestrador: dúvida de hábito vai para o agente do pilar (só conteúdo aprovado; resposta sempre pela trava)
    if (c.intencao === "duvida_habito") {
      const pilar = c.pilar || "alimentacao";
      const TAREFA_PILAR: Record<string, string> = { alimentacao: "nutricao", movimento: "educacao_fisica", bem_estar: "psicologia", sono: "escalonamento_conversa" };
      const ag = await carregarAgente(s, pilar, pac.id);
      if (ag && ag.status !== "desligado") {
        const r = await responderAgente(s, ag, textoLivre);
        await s.from("interacoes_ia").insert({ conversa_id: conv.id, finalidade: `agente_${ag.id}`, modelo: MODELO, entrada: textoLivre.slice(0, 500), saida: { ...r, versao: ag.versao } });
        if (r.precisa_profissional) await criarTarefa({ tipo: TAREFA_PILAR[pilar] ?? "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(48), descricao: `${ag.nome}: paciente precisa de plano individual (${r.motivo ?? "pedido do paciente"}). Avaliar encaminhamento a profissional parceiro. Mensagem: "${textoLivre.slice(0, 200)}"` });
        if (!r.fora_escopo && r.resposta) {
          const p = await proporSaida(s, { paciente_id: pac.id, conversa_id: conv.id, agente: ag.id, versao_agente: ag.versao, categoria: ag.categoria_saida, entrada: textoLivre, proposta: r.resposta, modelo: MODELO });
          if (p.modo === "direto") return enviar(() => wa.botoes(waId, rotuloIA(r.resposta), [{ id: "humano", titulo: "Falar com a equipe" }]), r.resposta, "ia");
          const aviso = avisoEmRevisao(p.prazo);
          return enviar(() => wa.texto(waId, aviso), aviso);
        }
        if (r.precisa_profissional) {
          const t = "Para isso o ideal é um plano feito sob medida por um profissional. Pedi para a equipe ver com você o encaminhamento. Enquanto isso, se tiver outra dúvida, pode mandar por aqui.";
          return enviar(() => wa.texto(waId, t), t);
        }
      }
      // Sem agente ativo para o pilar, ou fora do escopo do agente: vai para a equipe
      const { data: jaPilar } = await s.from("tarefas").select("id, descricao").eq("paciente_id", pac.id).eq("tipo", TAREFA_PILAR[pilar] ?? "escalonamento_conversa").in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle();
      if (jaPilar) await s.from("tarefas").update({ descricao: `${jaPilar.descricao}\n+ ${c.resumo_para_equipe}`.slice(0, 2000) }).eq("id", jaPilar.id);
      else await criarTarefa({ tipo: TAREFA_PILAR[pilar] ?? "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(24), descricao: `Dúvida de ${pilar}: ${c.resumo_para_equipe}` });
      const t = `Boa pergunta! Passei para a equipe, que responde por aqui ${prazoEquipe()}.`;
      return enviar(() => wa.texto(waId, t), t);
    }
    if (c.intencao === "duvida_servico" && c.resposta) {
      const r = await proporSaida(s, { paciente_id: pac.id, conversa_id: conv.id, agente: "atendimento", categoria: "resposta_servico", entrada: textoLivre, proposta: c.resposta, modelo: MODELO });
      if (r.modo === "direto") return enviar(() => wa.botoes(waId, rotuloIA(c.resposta), [{ id: "humano", titulo: "Falar com a equipe" }]), c.resposta, "ia");
      const aviso = avisoEmRevisao(r.prazo);
      return enviar(() => wa.texto(waId, aviso), aviso);
    }
    if (c.intencao === "check_in" && podeAbrir("m:checkin", pac.etapa)) return iniciarQuestionario("seguimento_semanal");
    if (c.intencao === "agendar") {
      await criarTarefa({ tipo: "teleconsulta", prioridade: "normal", sla_ate: horasDepois(24), descricao: `Pedido de consulta: ${c.resumo_para_equipe}` });
      return enviar(() => wa.texto(waId, "Pedido de consulta registrado. A equipe envia opções de horário por aqui."), "agendar");
    }
    const tipo = c.intencao === "efeito_colateral" ? "evento_adverso" : "escalonamento_conversa";
    // Uma tarefa de conversa aberta por paciente: mensagens seguintes entram nela em vez de abrir outra
    const { data: jaAberta } = tipo === "escalonamento_conversa"
      ? await s.from("tarefas").select("id, descricao").eq("paciente_id", pac.id).eq("tipo", tipo).in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle()
      : { data: null };
    if (jaAberta) await s.from("tarefas").update({ descricao: `${jaAberta.descricao}\n+ ${c.resumo_para_equipe}`.slice(0, 2000) }).eq("id", jaAberta.id);
    else await criarTarefa({ tipo, prioridade: c.intencao === "efeito_colateral" ? "alta" : "normal", sla_ate: horasDepois(c.intencao === "efeito_colateral" ? 4 : 8), descricao: c.resumo_para_equipe });
    const msg = c.intencao === "logistica_entrega"
      ? "A compra e a entrega do medicamento são combinadas com a farmácia onde você comprou. Registrei sua pergunta: se o atraso puder afetar a próxima aplicação, a equipe orienta por aqui."
      : jaAberta
        ? `Anotei e juntei ao seu atendimento, que já está com a equipe. A resposta chega por aqui ${prazoEquipe()}.`
        : `Encaminhei sua mensagem para a equipe clínica, que responde por aqui ${prazoEquipe()}. Se for algo urgente (dor forte, vômitos que não param, desmaio), procure o pronto-socorro ou ligue 192.`;
    return enviar(() => wa.texto(waId, msg), msg);
  }
}
