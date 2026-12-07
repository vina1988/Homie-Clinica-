/**
 * Menu do app no WhatsApp: a "tela inicial" (lista nativa) e os módulos.
 * Cada módulo responde com mensagens do WhatsApp e grava o que importa no prontuário.
 */
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import * as wa from "./whatsapp.ts";
import { horasDepois } from "./db.ts";
import { EVENTOS } from "./engine.ts";
import { MARCA } from "./marca.ts";
import { horariosLivres, opcoesParaPaciente, reservar, consultaAtiva, cancelar, textoConfirmacao, emailConsulta, linkSala } from "./teleconsulta.ts";
import { rotuloSlot, idSlot, lerIdSlot, quandoExtenso, dataBR as dataISO_BR, somaDias } from "./agenda.ts";

export const MENU = {
  texto: "O que você quer fazer agora? Escolha uma opção. (Digite *menu* a qualquer momento para voltar aqui.)",
  itens: [
    { id: "m:plano", titulo: "Meu plano", descricao: "Fase, próxima aplicação e metas" },
    { id: "m:checkin", titulo: "Check-in", descricao: "Peso, dose, efeitos, proteína, treino" },
    { id: "m:agendar", titulo: "Agendar consulta", descricao: "Médico, nutrição ou psicologia" },
    { id: "m:sintoma", titulo: "Sintoma ou efeito", descricao: "Contar algo que você está sentindo" },
    { id: "m:receita", titulo: "Receita", descricao: "Validade, renovação e onde comprar" },
    { id: "m:aprender", titulo: "Aprender", descricao: "Dicas da sua fase do tratamento" },
    { id: "m:evolucao", titulo: "Minha evolução", descricao: "Peso e marcos" },
    { id: "m:arquivos", titulo: "Enviar exame ou foto", descricao: "Exames, foto da balança, fotos de progresso" },
    { id: "m:privacidade", titulo: "Dados e privacidade", descricao: "Termos, cópia ou exclusão dos dados" },
    { id: "humano", titulo: "Falar com a equipe", descricao: "Atendimento humano" },
  ],
};

/**
 * Elegibilidade por fase da jornada. O paciente é identificado pelo número do WhatsApp (pacientes.wa_id, com as
 * variantes do nono dígito) e a fase vem de pacientes.etapa. Cada fase só vê, e só consegue abrir, o que faz sentido:
 * quem ainda não tem plano de cuidado não registra check-in, não vê evolução nem receita.
 */
export type Fase = "prospect" | "avaliacao" | "tratamento" | "sem_medicacao" | "inativo";
export function faseDoPaciente(etapa?: string | null): Fase {
  switch (etapa) {
    case "aguardando_medico": case "consulta_agendada": return "avaliacao";
    case "em_tratamento": case "manutencao": return "tratamento";
    case "nao_elegivel": case "bloqueado": return "sem_medicacao";
    case "pausado": case "encerrado": return "inativo";
    default: return "prospect"; // novo, consentimento, triagem ou sem etapa
  }
}
const ITEM = Object.fromEntries(MENU.itens.map((i) => [i.id, i])) as Record<string, { id: string; titulo: string; descricao: string }>;
const EXTRA: Record<string, { id: string; titulo: string; descricao: string }> = {
  "m:comecar": { id: "m:comecar", titulo: "Começar avaliação", descricao: "Questionário de saúde gratuito" },
  "m:como": { id: "m:como", titulo: "Como funciona", descricao: "Jornada, equipe e custos" },
  "status": { id: "status", titulo: "Ver andamento", descricao: "Onde está a sua avaliação" },
  "m:arquivos_exame": { id: "m:arquivos", titulo: "Enviar exames", descricao: "Foto ou PDF dos seus exames" },
  "m:retomar": { id: "m:retomar", titulo: "Retomar acompanhamento", descricao: "Voltar a falar com a equipe" },
  "m:complemento": { id: "m:complemento", titulo: "Completar meu perfil", descricao: "4 min: hábitos e histórico" },
};
const POR_FASE: Record<Fase, string[]> = {
  prospect: ["m:comecar", "m:como", "m:privacidade", "humano"],
  avaliacao: ["status", "m:arquivos_exame", "m:complemento", "m:sintoma", "m:como", "m:privacidade", "humano"],
  tratamento: MENU.itens.map((i) => i.id),
  sem_medicacao: ["m:plano", "m:agendar", "m:aprender", "m:arquivos", "m:privacidade", "humano"],
  inativo: ["m:retomar", "m:arquivos", "m:privacidade", "humano"],
};
export function menuDaFase(etapa?: string | null) {
  const fase = faseDoPaciente(etapa);
  return POR_FASE[fase].map((id) => EXTRA[id] ?? ITEM[id]).filter(Boolean);
}
/** Itens do menu que exigem plano de cuidado (ou fase específica). Comandos fora desta lista ficam livres. */
const RESTRITOS = ["m:complemento", "m:plano", "m:checkin", "m:agendar", "m:receita", "m:aprender", "m:evolucao", "m:arquivos", "m:sintoma", "m:retomar", "m:comecar", "ag:", "ev:", "cont:"];
export function podeAbrir(id: string, etapa?: string | null): boolean {
  if (!RESTRITOS.some((r) => id === r || (r.endsWith(":") && id.startsWith(r)))) return true;
  const ids = POR_FASE[faseDoPaciente(etapa)];
  const base = id.startsWith("ag:") ? "m:agendar" : id.startsWith("ev:") ? "m:evolucao" : id.startsWith("cont:") ? "m:aprender" : id;
  if (base === "m:arquivos") return ids.includes("m:arquivos") || ids.includes("m:arquivos_exame");
  if (id === "ag:minha") return true;
  if (base === "m:complemento") return ["avaliacao", "tratamento", "sem_medicacao"].includes(faseDoPaciente(etapa)); // consulta já marcada pela equipe: o paciente sempre pode ver ou remarcar
  return ids.includes(base);
}

// Conteúdo de exemplo da trilha (a versão final é escrita e aprovada pela equipe clínica).
export const CONTEUDOS: { id: string; fase: string; titulo: string; texto: string }[] = [
  { id: "c1", fase: "inicio", titulo: "Como aplicar a caneta", texto: "Aplique sempre no mesmo dia da semana, na barriga, coxa ou braço, trocando o local a cada semana. Guarde a caneta na geladeira antes do primeiro uso. Se esquecer, fale com a equipe antes de aplicar em dobro: nunca dobre a dose." },
  { id: "c2", fase: "inicio", titulo: "Náusea nas primeiras semanas", texto: "É comum e costuma passar. Coma devagar, em porções menores, pare ao sentir-se satisfeito, evite frituras e beba água ao longo do dia. Vômitos que não param ou dor forte na barriga: avise a equipe na hora." },
  { id: "c3", fase: "titulacao", titulo: "Proteína em todas as refeições", texto: "Para perder gordura e preservar músculo, inclua uma fonte de proteína em cada refeição: ovos, frango, peixe, carne magra, iogurte, queijo, feijão, lentilha. A nutricionista ajusta a quantidade para você." },
  { id: "c4", fase: "titulacao", titulo: "Treino de força", texto: "Duas a três sessões por semana de exercícios de força (agachamento, flexão adaptada, elástico) ajudam a manter a massa muscular. Comece leve; o educador físico da equipe monta seu plano." },
  { id: "c5", fase: "manutencao", titulo: "Manter o resultado", texto: "Parar por conta própria costuma trazer o peso de volta. Qualquer mudança de dose ou pausa é decidida com o médico, com um plano para proteger o que você conquistou." },
];

type Ctx = {
  // deno-lint-ignore no-explicit-any
  s: SupabaseClient<any, any, any>;
  // deno-lint-ignore no-explicit-any
  pac: any; conv: any; waId: string; id: string;
  enviar: (fn: () => Promise<wa.Envio>, conteudo: string, autor?: "ia" | "sistema") => Promise<void>;
  iniciarQuestionario: (qid: string, intro?: string) => Promise<unknown>;
};

const VOLTAR = [{ id: "menu", titulo: "Menu" }, { id: "humano", titulo: "Falar com a equipe" }];
const dataBR = (d: Date) => d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export const NAO_TRATADO = "nao_tratado";
export async function tratarMenu(c: Ctx): Promise<unknown> {
  const { s, pac, waId, id, enviar } = c;
  const [mod, arg] = [id.split(":")[0], id.split(":").slice(1).join(":")];
  const tarefa = (t: Record<string, unknown>) => s.from("tarefas").insert({ paciente_id: pac.id, ...t });

  // Elegibilidade: opção fora da fase do paciente não abre (vale também para atalhos digitados e botões antigos)
  if (!podeAbrir(id, pac.etapa)) {
    const fase = faseDoPaciente(pac.etapa);
    const msg = fase === "prospect"
      ? "Essa opção fica disponível depois que você começar o acompanhamento com um plano de cuidado. O primeiro passo é a avaliação gratuita, feita aqui mesmo."
      : fase === "avaliacao"
      ? "Essa opção fica disponível depois que o médico revisar a sua avaliação e o seu plano de cuidado começar. Enquanto isso, posso mostrar o andamento ou receber os seus exames."
      : fase === "inativo"
      ? "Seu acompanhamento está pausado ou encerrado, então essa opção não está ativa. Se quiser voltar, a equipe retoma com você."
      : "Essa opção não faz parte do seu plano atual. Se tiver dúvida, a equipe explica.";
    const botoes = fase === "prospect" ? [{ id: "m:comecar", titulo: "Começar avaliação" }, { id: "humano", titulo: "Falar com a equipe" }]
      : fase === "avaliacao" ? [{ id: "status", titulo: "Ver andamento" }, { id: "m:arquivos", titulo: "Enviar exames" }, { id: "humano", titulo: "Falar com a equipe" }]
      : fase === "inativo" ? [{ id: "m:retomar", titulo: "Retomar" }, { id: "humano", titulo: "Falar com a equipe" }]
      : VOLTAR;
    return enviar(() => wa.botoes(waId, msg, botoes), `fora da fase: ${id}`);
  }

  if (id === "m:comecar") {
    if (["questionario", "questionario_pausado"].includes(c.conv?.estado)) {
      return enviar(() => wa.botoes(waId, "Você já começou a sua avaliação. Quer continuar de onde parou? O que você já respondeu está salvo.", [{ id: "q:continuar", titulo: "Continuar" }, { id: "humano", titulo: "Falar com a equipe" }]), "avaliação em andamento");
    }
    return c.iniciarQuestionario("triagem_inicial", "Vamos começar a sua avaliação. São perguntas de saúde que o médico precisa para indicar o melhor caminho para você.");
  }
  if (id === "m:como") {
    const t = "*Como funciona a Homie*\n\n1. Você responde a avaliação de saúde aqui pelo WhatsApp. É gratuita.\n2. Um médico da equipe analisa em até 48 horas.\n3. Se a equipe puder ajudar, você recebe o plano de cuidado, com médico, nutrição, psicologia e atividade física, e o acompanhamento acontece por aqui.\n4. Se a equipe não puder ajudar, nada é cobrado.";
    return enviar(() => wa.botoes(waId, t, faseDoPaciente(pac.etapa) === "prospect" ? [{ id: "m:comecar", titulo: "Começar avaliação" }, { id: "humano", titulo: "Falar com a equipe" }] : VOLTAR), "como funciona");
  }
  if (id === "m:complemento") {
    const { data: feito } = await s.from("respostas_questionario").select("id").eq("paciente_id", pac.id).eq("questionario_id", "complemento_perfil").eq("status", "concluido").limit(1).maybeSingle();
    if (feito) return enviar(() => wa.botoes(waId, "Você já completou o seu perfil, obrigado! Se algo mudou, conte para a equipe.", VOLTAR), "complemento já feito");
    return c.iniciarQuestionario("complemento_perfil", "Vamos completar o seu perfil: histórico, sono e rotina. Nada aqui muda a análise do médico; ajuda a montar um plano do seu jeito. Você pode pausar quando quiser.");
  }
  if (id === "m:retomar") {
    await tarefa({ tipo: "escalonamento_conversa", prioridade: "normal", sla_ate: new Date(Date.now() + 24 * 3600_000).toISOString(), descricao: "Paciente pausado ou encerrado pediu para retomar o acompanhamento." });
    return enviar(() => wa.botoes(waId, "Que bom ter você de volta. Avisei a equipe, que fala com você por aqui para combinar a retomada.", VOLTAR), "retomar");
  }

  if (id === "m:plano") {
    const { data: planos } = await s.from("planos_cuidado").select("dominio, acoes").eq("paciente_id", pac.id).eq("status", "ativo");
    const { data: prox } = await s.from("seguimentos").select("tipo, agendado_para").eq("paciente_id", pac.id).eq("status", "agendado").order("agendado_para").limit(3);
    const { data: rx } = await s.from("receitas").select("farmaco, status, assinada_em, validade_dias").eq("paciente_id", pac.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const etapas: Record<string, string> = { triagem: "avaliação em andamento", aguardando_medico: "aguardando revisão médica", consulta_agendada: "consulta marcada", em_tratamento: "em tratamento", manutencao: "manutenção", nao_elegivel: "acompanhamento de estilo de vida", pausado: "pausado" };
    const linhas = [`*Seu plano* — fase: ${etapas[pac.etapa] ?? pac.etapa}`];
    if (rx) linhas.push(`Receita: ${rx.status}${rx.assinada_em ? `, válida até ${new Date(new Date(rx.assinada_em).getTime() + rx.validade_dias * 86400000).toLocaleDateString("pt-BR")}` : ""}`);
    for (const p of planos ?? []) linhas.push(`• ${({ nutricional: "Nutrição", fisico: "Atividade física", mental: "Saúde mental", medico: "Médico" } as Record<string, string>)[p.dominio] ?? p.dominio}: ${(p.acoes ?? [])[0] ?? "em definição"}`);
    if (prox?.length) linhas.push("", "*Próximos passos*", ...prox.map((x: { tipo: string; agendado_para: string }) => `• ${x.tipo.replace("_", " ")}: ${dataBR(new Date(x.agendado_para))}`));
    const { data: pt } = await s.from("planos_terapeuticos").select("token_publico, token_expira_em").eq("paciente_id", pac.id).eq("status", "publicado").maybeSingle();
    if (pt?.token_publico && (!pt.token_expira_em || new Date(pt.token_expira_em) > new Date())) {
      linhas.push("", "Seu plano completo, com metas, semana e vídeos, está no botão abaixo.");
      return enviar(() => wa.ctaUrl(waId, linhas.join("\n"), "Abrir meu plano", `${Deno.env.get("PLANO_URL_BASE") ?? "https://clinica.healthops.com.br/plano.html"}#${pt.token_publico}`), "meu plano (link)");
    }
    if (!planos?.length) linhas.push("", "Seu plano completo aparece aqui depois da revisão médica.");
    return enviar(() => wa.botoes(waId, linhas.join("\n"), VOLTAR), "meu plano");
  }

  if (id === "m:checkin") return c.iniciarQuestionario("seguimento_semanal");

  if (id === "m:agendar") {
    return enviar(() => wa.lista(waId, "Com quem você quer a consulta?", "Escolher", [
      { id: "ag:medico", titulo: "Médico", descricao: "Avaliação, dose, efeitos" },
      { id: "ag:nutricional", titulo: "Nutrição", descricao: "Alimentação e proteína" },
      { id: "ag:mental", titulo: "Psicologia", descricao: "Fome emocional, ansiedade" },
      { id: "ag:fisico", titulo: "Educação física", descricao: "Plano de treino" },
      { id: "ag:presencial", titulo: "Atendimento presencial", descricao: "Direito garantido pela Lei 14.510" },
    ]), "agendar: escolher profissional");
  }
  // ---------- agenda real (teleconsulta) ----------
  const DOM_AREA = ["medico", "nutricional", "mental", "fisico"];
  const NOME_AREA: Record<string, string> = { medico: "médica", nutricional: "de nutrição", mental: "de psicologia", fisico: "de educação física", farmaceutico: "farmacêutica" };
  const DOM_PAPEL: Record<string, string> = { medico: "medico", diretor_tecnico: "medico", nutricionista: "nutricional", psicologo: "mental", educador_fisico: "fisico", farmaceutico: "farmaceutico", enfermagem: "enfermagem" };
  // deno-lint-ignore no-explicit-any
  const mostrarConsulta = async (a: any, intro = "Você já tem uma consulta marcada") => {
    const { data: pr } = await s.from("profissionais").select("nome, conselho, registro, uf").eq("id", a.profissional_id).single();
    return enviar(() => wa.botoes(waId, `${intro}: *${quandoExtenso(new Date(a.inicio))}*${pr ? `, com ${pr.nome}` : ""}.\n\nLink da sala: ${linkSala(a.token)}`, [
      { id: `ag:manter:${a.id}`, titulo: "Manter" }, { id: `ag:r:${a.id}`, titulo: "Remarcar" }, { id: `ag:x:${a.id}`, titulo: "Cancelar" }]), "agenda: consulta atual");
  };
  const mostrarHorarios = async (dom: string, aPartirDe?: string): Promise<unknown> => {
    const atual = await consultaAtiva(s, pac.id, dom);
    if (atual) return mostrarConsulta(atual);
    const { slots, cfg } = await horariosLivres(s, { dominio: dom, aPartirDe });
    if (!slots.length) {
      if (aPartirDe) return enviar(() => wa.botoes(waId, "Não há mais horários livres nos próximos dias. A equipe pode te oferecer um encaixe.", [{ id: "humano", titulo: "Falar com a equipe" }, { id: "menu", titulo: "Menu" }]), "agenda: sem mais horários");
      await tarefa({ tipo: dom === "medico" ? "teleconsulta" : ({ nutricional: "nutricao", mental: "psicologia", fisico: "educacao_fisica" } as Record<string, string>)[dom], dominio: dom, prioridade: "normal", sla_ate: horasDepois(8),
        descricao: `Paciente pediu consulta ${NOME_AREA[dom]} pelo WhatsApp, mas não há horários livres cadastrados: oferecer horário.` });
      return enviar(() => wa.botoes(waId, `Pedido registrado ✓ Ainda não há horários abertos para consulta ${NOME_AREA[dom]} nos próximos dias. A equipe vai te oferecer um horário por aqui.`, VOLTAR), "agenda: sem horários");
    }
    const ops = opcoesParaPaciente(slots, cfg.max_opcoes);
    const ultimoDia = dataISO_BR(ops[ops.length - 1].inicio);
    const temMais = slots.some((x) => dataISO_BR(x.inicio) > ultimoDia);
    const linhas = ops.map((o) => ({ id: idSlot(o), titulo: rotuloSlot(o.inicio), descricao: `Consulta ${NOME_AREA[dom]} · ${o.duracao_min} min` }));
    if (temMais) linhas.push({ id: `ag:mais:${dom}:${somaDias(ultimoDia, 1)}`, titulo: "Ver outros dias", descricao: "Mais opções de data" });
    return enviar(() => wa.lista(waId, `Escolha o horário da sua consulta ${NOME_AREA[dom]} por vídeo (horário de Brasília). Ela dura de 10 a 20 minutos.`, "Ver horários", linhas), "agenda: horários");
  };

  if (id === "ag:minha") {
    const atual = await consultaAtiva(s, pac.id);
    if (atual) return mostrarConsulta(atual);
    return tratarMenu({ ...c, id: "m:agendar" });
  }
  if (mod === "ag" && DOM_AREA.includes(arg)) return mostrarHorarios(arg);
  if (mod === "ag" && arg.startsWith("mais:")) { const [, dom, dia] = arg.split(":"); return DOM_AREA.includes(dom) ? mostrarHorarios(dom, dia) : NAO_TRATADO; }
  if (mod === "ag" && arg.startsWith("s:")) {
    const sl = lerIdSlot(id); if (!sl) return NAO_TRATADO;
    const { data: pr } = await s.from("profissionais").select("id, nome, conselho, registro, uf, papel").eq("id", sl.profissional_id).single();
    const dom = DOM_PAPEL[pr?.papel ?? ""] ?? "medico";
    const r = await reservar(s, { paciente_id: pac.id, profissional_id: sl.profissional_id, inicio: sl.inicio, dominio: dom, origem: "paciente" });
    if ("erro" in r) {
      if (r.erro === "ja_tem") { const a = await consultaAtiva(s, pac.id, dom); if (a) return mostrarConsulta(a); }
      if (r.erro === "ocupado") { await enviar(() => wa.texto(waId, "Esse horário acabou de ser ocupado ou não está mais disponível. Veja as opções atualizadas:"), "agenda: ocupado"); return mostrarHorarios(dom); }
      return enviar(() => wa.botoes(waId, "Não consegui marcar agora. Tente de novo em instantes ou fale com a equipe.", VOLTAR), "agenda: falha");
    }
    const a = r.agendamento;
    await s.from("engajamento").insert({ paciente_id: pac.id, evento: "consulta_marcada", pontos: 5, metadata: { dominio: dom, quando: a.inicio } });
    await enviar(() => wa.ctaUrl(waId, textoConfirmacao(a, pr), "Sala da consulta", linkSala(a.token)), "agenda: confirmada");
    const { data: p2 } = await s.from("pacientes").select("id, nome, email").eq("id", pac.id).single();
    if (p2?.email) {
      await emailConsulta(s, "confirmacao", a, p2, pr);
      return enviar(() => wa.texto(waId, `Também mandei a confirmação para ${p2.email}, com os lembretes antes da consulta.`), "agenda: email ok");
    }
    await s.from("conversas").update({ estado: "coleta_email", contexto: { ag_id: a.id } }).eq("id", c.conv.id);
    return enviar(() => wa.botoes(waId, "Para receber os lembretes da consulta (véspera e link na hora), qual o seu *e-mail*?", [{ id: "email:pular", titulo: "Prefiro não informar" }]), "agenda: pedir email");
  }
  if (mod === "ag" && /^(manter|ok|r|x|xc):[0-9a-f-]{36}$/.test(arg)) {
    const [acao, agId] = arg.split(":");
    const { data: a } = await s.from("agendamentos").select("*").eq("id", agId).eq("paciente_id", pac.id).maybeSingle();
    if (!a || !["marcado", "confirmado"].includes(a.status)) return enviar(() => wa.botoes(waId, "Essa consulta não está mais ativa. Digite *consulta* para ver ou marcar outra.", VOLTAR), "agenda: inativa");
    if (acao === "manter") return enviar(() => wa.botoes(waId, `Combinado, consulta mantida para ${quandoExtenso(new Date(a.inicio))}.`, VOLTAR), "agenda: mantida");
    if (acao === "ok") {
      await s.from("agendamentos").update({ status: "confirmado", confirmado_em: new Date().toISOString() }).eq("id", a.id);
      return enviar(() => wa.texto(waId, `Presença confirmada ✓ Até ${quandoExtenso(new Date(a.inicio))}.`), "agenda: confirmada pelo paciente");
    }
    if (acao === "x") return enviar(() => wa.botoes(waId, `Cancelar a consulta de ${quandoExtenso(new Date(a.inicio))}?`, [{ id: `ag:xc:${a.id}`, titulo: "Sim, cancelar" }, { id: `ag:manter:${a.id}`, titulo: "Manter" }]), "agenda: confirmar cancelamento");
    const motivo = acao === "r" ? "remarcação pelo paciente" : "cancelado pelo paciente";
    const cx = await cancelar(s, a.id, "paciente", motivo);
    if (cx) { const { data: p2 } = await s.from("pacientes").select("id, nome, email").eq("id", pac.id).single(); const { data: pr } = await s.from("profissionais").select("nome, conselho, registro, uf").eq("id", a.profissional_id).single(); if (acao === "xc") await emailConsulta(s, "cancelamento", a, p2, pr); }
    if (acao === "r") return mostrarHorarios(a.dominio);
    return enviar(() => wa.botoes(waId, "Consulta cancelada. Quando quiser marcar de novo, digite *consulta*.", VOLTAR), "agenda: cancelada");
  }
  if (id === "ag:presencial") {
    await tarefa({ tipo: "presencial", dominio: "medico", prioridade: "normal", sla_ate: horasDepois(8), descricao: "Paciente pediu atendimento presencial pelo WhatsApp (direito garantido pela Lei 14.510/2022): combinar local e horário." });
    return enviar(() => wa.botoes(waId, "Pedido de atendimento presencial registrado ✓ A equipe combina o local e o horário com você por aqui.", VOLTAR), "agenda: presencial");
  }
  if (mod === "ag" && arg.includes("|")) {
    const [dom, iso] = arg.split("|");
    const dominio = dom === "presencial" ? "medico" : dom;
    await tarefa({ tipo: dom === "presencial" ? "presencial" : dom === "medico" ? "teleconsulta" : ({ nutricional: "nutricao", mental: "psicologia", fisico: "educacao_fisica" } as Record<string, string>)[dom],
      dominio, prioridade: "normal", sla_ate: horasDepois(4), descricao: `Agendamento pedido pelo paciente para ${dataBR(new Date(iso))}` });
    await s.from("engajamento").insert({ paciente_id: pac.id, evento: "agendamento_pedido", pontos: 5, metadata: { dominio: dom, quando: iso } });
    return enviar(() => wa.botoes(waId, `Pedido registrado para ${dataBR(new Date(iso))}. A equipe confirma por aqui e, no horário, você recebe o link da consulta.`, VOLTAR), "agendamento registrado");
  }

  if (id === "m:sintoma") {
    return enviar(() => wa.lista(waId, "O que você está sentindo? Se for algo grave e urgente, ligue 192.", "Escolher", [
      { id: "ev:nausea_leve", titulo: "Náusea leve" }, { id: "ev:constipacao", titulo: "Prisão de ventre" },
      { id: "ev:diarreia_leve", titulo: "Diarreia leve" }, { id: "ev:reacao_local", titulo: "Reação na aplicação" },
      { id: "ev:vomitos_persistentes", titulo: "Vômitos que não param" }, { id: "ev:dor_abdominal_intensa", titulo: "Dor forte na barriga" },
      { id: "ev:dor_hipocondrio_ictericia", titulo: "Pele/olhos amarelos" }, { id: "ev:hipoglicemia", titulo: "Tontura, suor frio" },
      { id: "ev:perda_visual_subita", titulo: "Mudança súbita da visão" }, { id: "ev:outro", titulo: "Outro sintoma" },
    ]), "sintoma: escolher");
  }
  if (mod === "ev") {
    if (arg === "outro") {
      await c.s.from("conversas").update({ estado: "acompanhamento" }).eq("id", c.conv.id);
      return enviar(() => wa.texto(waId, "Me conte em uma mensagem o que você está sentindo, desde quando e se piorou. A equipe clínica vai ler."), "sintoma: outro");
    }
    const ev = EVENTOS[arg]; if (!ev) return NAO_TRATADO;
    const alerta = ev.gravidade === "sinal_alerta", grave = ev.gravidade === "grave";
    await s.from("eventos_adversos").insert({ paciente_id: pac.id, codigo: arg, gravidade: ev.gravidade, conduta: ev.conduta, notificar_vigimed: alerta || grave });
    await tarefa({ tipo: alerta ? "urgencia" : "evento_adverso", prioridade: alerta ? "urgente" : grave ? "alta" : "normal", sla_ate: horasDepois(alerta ? 0.25 : grave ? 4 : 24), descricao: `Paciente relatou pelo menu: ${arg}. Conduta de referência: ${ev.conduta}` });
    if (alerta) await c.s.from("conversas").update({ modo: "humano" }).eq("id", c.conv.id);
    const msg = alerta
      ? "Isso precisa de avaliação agora. Não aplique a próxima dose e procure o pronto-socorro ou ligue 192 se estiver forte. A equipe médica já foi acionada e vai falar com você em instantes."
      : grave
      ? "Obrigado por avisar. Um médico da equipe vai falar com você nas próximas horas. Enquanto isso, beba líquidos aos poucos e não aplique a próxima dose antes desse contato."
      : "Obrigado por avisar. Isso é comum no começo e costuma melhorar. Coma em porções menores, devagar, e beba água ao longo do dia. A equipe acompanha pelo seu próximo check-in; se piorar, escolha \"Sintoma\" de novo.";
    return enviar(() => wa.botoes(waId, msg, VOLTAR), `sintoma: ${arg}`);
  }

  if (id === "m:receita") {
    const { data: rx } = await s.from("receitas").select("farmaco, status, assinada_em, validade_dias, link_receita, codigo_receita").eq("paciente_id", pac.id).neq("status", "cancelada").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (rx?.link_receita) {
      const validade = rx.assinada_em ? `, válida até ${new Date(new Date(rx.assinada_em).getTime() + rx.validade_dias * 86400000).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : "";
      const msg = `Aqui está sua receita digital${validade}. Use na farmácia de sua escolha${rx.codigo_receita ? ` (código ${rx.codigo_receita})` : ""}. A renovação é feita pelo médico, depois de revisar seu acompanhamento.`;
      return enviar(() => wa.ctaUrl(waId, msg, "Abrir receita", rx.link_receita), "receita (link)");
    }
    if (rx) {
      const msg = `Sua receita está *${rx.status.replace("_", " ")}*. Assim que o médico assinar, eu te envio aqui o link para abrir na farmácia.`;
      return enviar(() => wa.botoes(waId, msg, VOLTAR), "receita");
    }
    // Sem receita: diz em que passo o paciente está, em vez de só "não tem"
    // O SLA interno da tarefa não é exposto (podia mostrar um prazo já vencido); o prazo público fica em "Ver andamento"
    const { data: t } = await s.from("tarefas").select("tipo").eq("paciente_id", pac.id).in("status", ["aberta", "em_andamento"]).in("tipo", ["revisao_assincrona", "teleconsulta", "renovacao_receita"]).order("created_at").limit(1).maybeSingle();
    const msg = t?.tipo === "teleconsulta"
      ? "A receita sai depois da consulta com o médico, se houver indicação. O próximo passo é marcar essa consulta."
      : t ? "Sua avaliação está com o médico. Se houver indicação, a receita sai em seguida e eu te envio aqui. Para ver o prazo, toque em *Ver andamento*."
      : "Você ainda não tem receita emitida. Ela sai depois da avaliação médica, se houver indicação.";
    const botoes = t?.tipo === "teleconsulta" ? [{ id: "ag:minha", titulo: "Marcar consulta" }, { id: "humano", titulo: "Falar com a equipe" }]
      : t ? [{ id: "status", titulo: "Ver andamento" }, { id: "humano", titulo: "Falar com a equipe" }]
      : [{ id: "humano", titulo: "Falar com a equipe" }, { id: "menu", titulo: "Menu" }];
    return enviar(() => wa.botoes(waId, msg, botoes), "receita");
  }

  if (id === "m:aprender") {
    const fase = pac.etapa === "manutencao" ? "manutencao" : pac.etapa === "em_tratamento" ? "titulacao" : "inicio";
    const itens = CONTEUDOS.filter((x) => x.fase === fase || (fase === "titulacao" && x.fase === "inicio"));
    return enviar(() => wa.lista(waId, "Escolha um tema da sua fase:", "Ver temas", itens.map((x) => ({ id: `cont:${x.id}`, titulo: x.titulo.slice(0, 24), descricao: x.titulo.length > 24 ? x.titulo : undefined }))), "aprender");
  }
  if (mod === "cont") {
    const ct = CONTEUDOS.find((x) => x.id === arg); if (!ct) return NAO_TRATADO;
    await s.from("engajamento").insert({ paciente_id: pac.id, evento: "conteudo_lido", pontos: 2, metadata: { conteudo: ct.id } });
    return enviar(() => wa.botoes(waId, `*${ct.titulo}*\n\n${ct.texto}`, [{ id: "m:aprender", titulo: "Outro tema" }, { id: "menu", titulo: "Menu" }]), `conteúdo ${ct.id}`);
  }

  if (id === "m:evolucao") {
    const { data: pesos } = await s.from("medidas").select("valor, medido_em").eq("paciente_id", pac.id).eq("tipo", "peso").order("medido_em");
    if (!pesos?.length) return enviar(() => wa.botoes(waId, "Ainda não há pesagens registradas. Faça um check-in para começar.", [{ id: "m:checkin", titulo: "Fazer check-in" }, { id: "menu", titulo: "Menu" }]), "evolução vazia");
    const ini = Number(pesos[0].valor), atu = Number(pesos[pesos.length - 1].valor);
    const perda = Math.round(((ini - atu) / ini) * 1000) / 10;
    const marcos = [5, 10, 15].map((m) => `${perda >= m ? "✅" : "⬜"} ${m}%`).join("  ");
    const linhas = pesos.slice(-6).map((p: { valor: number; medido_em: string }) => `${new Date(p.medido_em).toLocaleDateString("pt-BR")}: ${p.valor} kg`);
    return enviar(() => wa.botoes(waId, `*Sua evolução*\nInício: ${ini} kg · Hoje: ${atu} kg · ${perda > 0 ? `−${perda}%` : "sem perda ainda"}\n\nMarcos: ${marcos}\n\n${linhas.join("\n")}`, VOLTAR), "evolução");
  }

  if (id === "m:privacidade") {
    return enviar(() => wa.lista(waId, "Seus dados de saúde são protegidos pela LGPD. O que você precisa?", "Escolher", [
      { id: "m:priv_termos", titulo: "Ver termos" }, { id: "m:priv_copia", titulo: "Pedir cópia dos dados" }, { id: "m:priv_excluir", titulo: "Pedir exclusão" },
    ]), "privacidade");
  }
  if (id === "m:priv_termos") return enviar(() => wa.botoes(waId, `Termos de uso e privacidade: ${MARCA.linkTermos}`, VOLTAR), "termos");
  if (id === "m:priv_copia" || id === "m:priv_excluir") {
    await tarefa({ tipo: "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(72), descricao: `Pedido LGPD: ${id === "m:priv_copia" ? "cópia dos dados" : "exclusão (atenção: prontuário tem guarda obrigatória)"}` });
    return enviar(() => wa.botoes(waId, "Pedido registrado. O encarregado de dados responde por aqui em até 15 dias.", VOLTAR), "pedido LGPD");
  }
  return NAO_TRATADO;
}
