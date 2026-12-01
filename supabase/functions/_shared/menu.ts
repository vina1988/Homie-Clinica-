/**
 * Menu do app no WhatsApp: a "tela inicial" (lista nativa) e os módulos.
 * Cada módulo responde com mensagens do WhatsApp e grava o que importa no prontuário.
 */
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import * as wa from "./whatsapp.ts";
import { horasDepois } from "./db.ts";
import { EVENTOS } from "./engine.ts";
import { MARCA } from "./marca.ts";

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
  enviar: (fn: Promise<wa.Envio>, conteudo: string, autor?: "ia" | "sistema") => Promise<void>;
  iniciarQuestionario: (qid: string, intro?: string) => Promise<unknown>;
};

const VOLTAR = [{ id: "menu", titulo: "Menu" }, { id: "humano", titulo: "Falar com a equipe" }];
const dataBR = (d: Date) => d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export const NAO_TRATADO = "nao_tratado";
export async function tratarMenu(c: Ctx): Promise<unknown> {
  const { s, pac, waId, id, enviar } = c;
  const [mod, arg] = [id.split(":")[0], id.split(":").slice(1).join(":")];
  const tarefa = (t: Record<string, unknown>) => s.from("tarefas").insert({ paciente_id: pac.id, ...t });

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
      return enviar(wa.ctaUrl(waId, linhas.join("\n"), "Abrir meu plano", `${Deno.env.get("PLANO_URL_BASE") ?? "https://clinica.healthops.com.br/plano.html"}#${pt.token_publico}`), "meu plano (link)");
    }
    if (!planos?.length) linhas.push("", "Seu plano completo aparece aqui depois da revisão médica.");
    return enviar(wa.botoes(waId, linhas.join("\n"), VOLTAR), "meu plano");
  }

  if (id === "m:checkin") return c.iniciarQuestionario("seguimento_semanal");

  if (id === "m:agendar") {
    return enviar(wa.lista(waId, "Com quem você quer a consulta?", "Escolher", [
      { id: "ag:medico", titulo: "Médico", descricao: "Avaliação, dose, efeitos" },
      { id: "ag:nutricional", titulo: "Nutrição", descricao: "Alimentação e proteína" },
      { id: "ag:mental", titulo: "Psicologia", descricao: "Fome emocional, ansiedade" },
      { id: "ag:fisico", titulo: "Educação física", descricao: "Plano de treino" },
      { id: "ag:presencial", titulo: "Atendimento presencial", descricao: "Direito garantido pela Lei 14.510" },
    ]), "agendar: escolher profissional");
  }
  if (mod === "ag" && !arg.includes("|")) {
    // Horários de exemplo; na v0.4 vêm da agenda real da equipe (WhatsApp Flow com troca de dados)
    const slots: Date[] = [];
    const d = new Date(); d.setUTCMinutes(0, 0, 0);
    for (let dia = 1; slots.length < 6 && dia < 8; dia++) {
      const base = new Date(d.getTime() + dia * 86400000);
      const dow = new Date(base.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" })).getDay();
      if (dow === 0 || dow === 6) continue;
      for (const h of [12, 17, 21]) { const x = new Date(base); x.setUTCHours(h); slots.push(x); } // 9h, 14h, 18h em Brasília
    }
    return enviar(wa.lista(waId, "Escolha um horário (horário de Brasília):", "Ver horários",
      slots.slice(0, 6).map((x) => ({ id: `ag:${arg}|${x.toISOString()}`, titulo: dataBR(x) }))), "agendar: horários");
  }
  if (mod === "ag" && arg.includes("|")) {
    const [dom, iso] = arg.split("|");
    const dominio = dom === "presencial" ? "medico" : dom;
    await tarefa({ tipo: dom === "presencial" ? "presencial" : dom === "medico" ? "teleconsulta" : ({ nutricional: "nutricao", mental: "psicologia", fisico: "educacao_fisica" } as Record<string, string>)[dom],
      dominio, prioridade: "normal", sla_ate: horasDepois(4), descricao: `Agendamento pedido pelo paciente para ${dataBR(new Date(iso))}` });
    await s.from("engajamento").insert({ paciente_id: pac.id, evento: "agendamento_pedido", pontos: 5, metadata: { dominio: dom, quando: iso } });
    return enviar(wa.botoes(waId, `Pedido registrado para ${dataBR(new Date(iso))}. A equipe confirma por aqui e, no horário, você recebe o link da consulta.`, VOLTAR), "agendamento registrado");
  }

  if (id === "m:sintoma") {
    return enviar(wa.lista(waId, "O que você está sentindo? Se for algo grave e urgente, ligue 192.", "Escolher", [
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
      return enviar(wa.texto(waId, "Me conte em uma mensagem o que você está sentindo, desde quando e se piorou. A equipe clínica vai ler."), "sintoma: outro");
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
    return enviar(wa.botoes(waId, msg, VOLTAR), `sintoma: ${arg}`);
  }

  if (id === "m:receita") {
    const { data: rx } = await s.from("receitas").select("farmaco, status, assinada_em, validade_dias").eq("paciente_id", pac.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const msg = rx
      ? `Sua receita está *${rx.status.replace("_", " ")}*${rx.assinada_em ? `, válida até ${new Date(new Date(rx.assinada_em).getTime() + rx.validade_dias * 86400000).toLocaleDateString("pt-BR")}` : ""}. Ela pode ser usada na farmácia de sua escolha. A renovação é feita pelo médico, depois de revisar seu acompanhamento.`
      : "Você ainda não tem receita emitida. Ela sai depois da avaliação médica, se houver indicação.";
    return enviar(wa.botoes(waId, msg, VOLTAR), "receita");
  }

  if (id === "m:aprender") {
    const fase = pac.etapa === "manutencao" ? "manutencao" : pac.etapa === "em_tratamento" ? "titulacao" : "inicio";
    const itens = CONTEUDOS.filter((x) => x.fase === fase || (fase === "titulacao" && x.fase === "inicio"));
    return enviar(wa.lista(waId, "Escolha um tema da sua fase:", "Ver temas", itens.map((x) => ({ id: `cont:${x.id}`, titulo: x.titulo.slice(0, 24), descricao: x.titulo.length > 24 ? x.titulo : undefined }))), "aprender");
  }
  if (mod === "cont") {
    const ct = CONTEUDOS.find((x) => x.id === arg); if (!ct) return NAO_TRATADO;
    await s.from("engajamento").insert({ paciente_id: pac.id, evento: "conteudo_lido", pontos: 2, metadata: { conteudo: ct.id } });
    return enviar(wa.botoes(waId, `*${ct.titulo}*\n\n${ct.texto}`, [{ id: "m:aprender", titulo: "Outro tema" }, { id: "menu", titulo: "Menu" }]), `conteúdo ${ct.id}`);
  }

  if (id === "m:evolucao") {
    const { data: pesos } = await s.from("medidas").select("valor, medido_em").eq("paciente_id", pac.id).eq("tipo", "peso").order("medido_em");
    if (!pesos?.length) return enviar(wa.botoes(waId, "Ainda não há pesagens registradas. Faça um check-in para começar.", [{ id: "m:checkin", titulo: "Fazer check-in" }, { id: "menu", titulo: "Menu" }]), "evolução vazia");
    const ini = Number(pesos[0].valor), atu = Number(pesos[pesos.length - 1].valor);
    const perda = Math.round(((ini - atu) / ini) * 1000) / 10;
    const marcos = [5, 10, 15].map((m) => `${perda >= m ? "✅" : "⬜"} ${m}%`).join("  ");
    const linhas = pesos.slice(-6).map((p: { valor: number; medido_em: string }) => `${new Date(p.medido_em).toLocaleDateString("pt-BR")}: ${p.valor} kg`);
    return enviar(wa.botoes(waId, `*Sua evolução*\nInício: ${ini} kg · Hoje: ${atu} kg · ${perda > 0 ? `−${perda}%` : "sem perda ainda"}\n\nMarcos: ${marcos}\n\n${linhas.join("\n")}`, VOLTAR), "evolução");
  }

  if (id === "m:privacidade") {
    return enviar(wa.lista(waId, "Seus dados de saúde são protegidos pela LGPD. O que você precisa?", "Escolher", [
      { id: "m:priv_termos", titulo: "Ver termos" }, { id: "m:priv_copia", titulo: "Pedir cópia dos dados" }, { id: "m:priv_excluir", titulo: "Pedir exclusão" },
    ]), "privacidade");
  }
  if (id === "m:priv_termos") return enviar(wa.botoes(waId, `Termos de uso e privacidade: ${MARCA.linkTermos}`, VOLTAR), "termos");
  if (id === "m:priv_copia" || id === "m:priv_excluir") {
    await tarefa({ tipo: "escalonamento_conversa", prioridade: "normal", sla_ate: horasDepois(72), descricao: `Pedido LGPD: ${id === "m:priv_copia" ? "cópia dos dados" : "exclusão (atenção: prontuário tem guarda obrigatória)"}` });
    return enviar(wa.botoes(waId, "Pedido registrado. O encarregado de dados responde por aqui em até 15 dias.", VOLTAR), "pedido LGPD");
  }
  return NAO_TRATADO;
}
