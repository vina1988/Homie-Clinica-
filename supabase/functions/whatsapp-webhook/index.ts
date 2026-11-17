/**
 * Webhook do WhatsApp Cloud API — jornada clínica conversacional.
 *
 * Ordem de decisão em cada mensagem recebida:
 *  1. Sinal de alerta (regra determinística) → urgência humana, sempre.
 *  2. Conversa em modo humano → só registra e mantém a tarefa aberta.
 *  3. Máquina de estados: consentimentos → questionário → avaliação (motor) → fila médica → acompanhamento.
 *  4. Texto livre fora de questionário → IA restrita classifica; dúvida clínica vai para a equipe.
 */
import { db, horasDepois } from "../_shared/db.ts";
import * as wa from "../_shared/whatsapp.ts";
import { classificar, interpretarResposta, LLM_ATIVO, MODELO } from "../_shared/llm.ts";
import { avaliarInicial, avaliarRetorno, triarTexto, EVENTOS, type Respostas } from "../_shared/engine.ts";
import { QUESTIONARIOS, interpretar, proximoItem, setCampo, condicaoOk } from "../_shared/questionarios.ts";

const VERIFY = Deno.env.get("WA_VERIFY_TOKEN") ?? "";
const DT = Deno.env.get("DIRETOR_TECNICO_APRESENTACAO") ?? "Diretor técnico: [nome], CRM-[UF] [número]";
const TERMO_VERSAO = Deno.env.get("TERMOS_VERSAO") ?? "v0-rascunho";
const LINK_TERMOS = Deno.env.get("LINK_TERMOS") ?? "https://boltsaude.com.br/termos";

type Ctx = { qid?: string; idx?: number; resposta_id?: string; respostas?: Record<string, unknown>; tentativas?: number };

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === "GET") {
    if (url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === VERIFY && VERIFY)
      return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
    return new Response("forbidden", { status: 403 });
  }
  const bruto = await req.text();
  if (!(await wa.assinaturaValida(req, bruto))) return new Response("assinatura inválida", { status: 401 });

  const body = JSON.parse(bruto);
  const tarefas: Promise<unknown>[] = [];
  for (const entry of body.entry ?? []) for (const ch of entry.changes ?? []) {
    const v = ch.value ?? {};
    for (const st of v.statuses ?? []) tarefas.push(Promise.resolve(db().from("mensagens").update({ status_entrega: st.status }).eq("wa_message_id", st.id)));
    for (const m of v.messages ?? []) tarefas.push(processar(m, v.contacts?.[0]).catch((e) => console.error("erro processar", e)));
  }
  await Promise.all(tarefas);
  return new Response("ok", { status: 200 }); // a Meta reenvia se não receber 200 rápido
});

async function processar(m: Record<string, any>, contato?: Record<string, any>) {
  const s = db();
  const waId: string = m.from;
  const textoLivre: string = m.text?.body ?? m.button?.text ?? "";
  const idInterativo: string | undefined = m.interactive?.button_reply?.id ?? m.interactive?.list_reply?.id ?? m.button?.payload;
  const exibido = textoLivre || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || `[${m.type}]`;

  // Paciente e conversa
  let { data: pac } = await s.from("pacientes").select("*").eq("wa_id", waId).maybeSingle();
  if (!pac) ({ data: pac } = await s.from("pacientes").insert({ wa_id: waId, nome: contato?.profile?.name ?? null }).select().single());
  let { data: conv } = await s.from("conversas").select("*").eq("paciente_id", pac.id).maybeSingle();
  if (!conv) ({ data: conv } = await s.from("conversas").insert({ paciente_id: pac.id }).select().single());

  // Idempotência: a Meta pode reenviar o mesmo evento
  const { error: dup } = await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "entrada", autor: "paciente", wa_message_id: m.id, tipo: m.type, conteudo: exibido, payload: m });
  if (dup?.code === "23505") return;
  await s.from("conversas").update({ ultima_entrada_em: new Date().toISOString() }).eq("id", conv.id);

  const ctx: Ctx = conv.contexto ?? {};
  const enviar = async (fn: Promise<{ id?: string }>, conteudo: string, autor: "ia" | "sistema" = "sistema") => {
    const r = await fn;
    await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "saida", autor, wa_message_id: r.id, conteudo });
  };
  const setEstado = (estado: string, contexto: Ctx = ctx, extra: Record<string, unknown> = {}) =>
    s.from("conversas").update({ estado, contexto, ...extra }).eq("id", conv.id);
  const criarTarefa = (t: Record<string, unknown>) => s.from("tarefas").insert({ paciente_id: pac.id, ...t }).select().single();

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
      return enviar(wa.texto(waId, msg), msg);
    }
  }

  // 2) Modo humano: a equipe conduz pelo console
  if (conv.modo === "humano") {
    const { data: aberta } = await s.from("tarefas").select("id").eq("paciente_id", pac.id).eq("tipo", "escalonamento_conversa").in("status", ["aberta", "em_andamento"]).maybeSingle();
    if (!aberta) await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: `Nova mensagem: "${exibido.slice(0, 200)}"` });
    return;
  }

  if (idInterativo === "humano") {
    await setEstado(conv.estado, ctx, { modo: "humano" });
    await criarTarefa({ tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: "Paciente pediu para falar com a equipe" });
    return enviar(wa.texto(waId, "Certo! Chamei alguém da equipe, que responde por aqui em breve (horário de atendimento: 8h às 20h)."), "escalonado");
  }

  // 3) Máquina de estados
  switch (conv.estado) {
    case "inicio": {
      const msg = `Olá${pac.nome ? `, ${pac.nome.split(" ")[0]}` : ""}! Aqui é a Bolt Med, programa de cuidado contínuo da obesidade com equipe médica, nutrição, psicologia e educação física.\n\n${DT}.\n\nPara começar, preciso do seu consentimento para tratar dados de saúde (LGPD, art. 11). Usamos um assistente com inteligência artificial para organizar as perguntas; as decisões clínicas são sempre de um médico. Termos: ${LINK_TERMOS}\n\nVocê concorda?`;
      await setEstado("consent_lgpd");
      return enviar(wa.botoes(waId, msg, [{ id: "lgpd:s", titulo: "Concordo" }, { id: "lgpd:n", titulo: "Não concordo" }, { id: "humano", titulo: "Falar com a equipe" }]), msg);
    }
    case "consent_lgpd": {
      const ok = idInterativo === "lgpd:s" || /^(sim|concordo|aceito|ok)\b/i.test(textoLivre);
      const nao = idInterativo === "lgpd:n" || /^(n[aã]o)\b/i.test(textoLivre);
      if (!ok && !nao) return enviar(wa.botoes(waId, "Por favor, toque em uma das opções para continuar.", [{ id: "lgpd:s", titulo: "Concordo" }, { id: "lgpd:n", titulo: "Não concordo" }]), "reforço consentimento");
      const evid = { wa_message_id: m.id, termos: LINK_TERMOS, em: new Date().toISOString() };
      await s.from("consentimentos").insert([
        { paciente_id: pac.id, tipo: "lgpd_dados_saude", versao_termo: TERMO_VERSAO, aceito: ok, evidencia: evid },
        { paciente_id: pac.id, tipo: "uso_ia", versao_termo: TERMO_VERSAO, aceito: ok, evidencia: evid },
        { paciente_id: pac.id, tipo: "comunicacao_whatsapp", versao_termo: TERMO_VERSAO, aceito: ok, evidencia: evid },
      ]);
      if (!ok) { await setEstado("sem_consentimento"); return enviar(wa.texto(waId, "Tudo bem. Sem esse consentimento não consigo seguir com a avaliação. Se mudar de ideia, é só mandar \"oi\"."), "sem consentimento"); }
      await s.from("pacientes").update({ etapa: "consentimento" }).eq("id", pac.id);
      const msg = "Obrigado! Agora, o termo de atendimento por telemedicina (Res. CFM 2.314/2022): a avaliação e o acompanhamento serão feitos à distância por médicos, com consulta por vídeo quando necessário e consulta presencial pelo menos a cada 6 meses durante o tratamento. Você autoriza?";
      await setEstado("consent_tele");
      return enviar(wa.botoes(waId, msg, [{ id: "tele:s", titulo: "Autorizo" }, { id: "tele:n", titulo: "Não autorizo" }]), msg);
    }
    case "sem_consentimento": {
      await setEstado("inicio");
      return processar({ ...m, id: `${m.id}-retry` }, contato);
    }
    case "consent_tele": {
      const ok = idInterativo === "tele:s" || /^(sim|autorizo|aceito|ok)\b/i.test(textoLivre);
      await s.from("consentimentos").insert({ paciente_id: pac.id, tipo: "telemedicina", versao_termo: TERMO_VERSAO, aceito: ok, evidencia: { wa_message_id: m.id } });
      if (!ok) { await setEstado("sem_consentimento"); return enviar(wa.texto(waId, "Entendido. O atendimento depende dessa autorização. Se quiser conversar com a equipe antes, responda \"equipe\"."), "sem tcle"); }
      return iniciarQuestionario("triagem_inicial", "São cerca de 40 perguntas rápidas (8 a 10 minutos). Pode responder no seu ritmo; se parar, continuamos de onde parou.");
    }
    case "questionario":
      return responderQuestionario();
    default:
      return textoLivreForaDeQuestionario();
  }

  // ---------- helpers que usam o escopo da mensagem ----------
  async function iniciarQuestionario(qid: string, intro?: string) {
    const q = QUESTIONARIOS[qid];
    const { data: resp } = await s.from("respostas_questionario").insert({ paciente_id: pac.id, questionario_id: q.id, questionario_versao: q.versao }).select().single();
    const novo: Ctx = { qid, idx: proximoItem(q, -1, {}), resposta_id: resp.id, respostas: {}, tentativas: 0 };
    await setEstado("questionario", novo);
    if (qid === "triagem_inicial") await s.from("pacientes").update({ etapa: "triagem" }).eq("id", pac.id);
    if (intro) await enviar(wa.texto(waId, intro), intro);
    const item = q.itens[novo.idx!];
    return enviar(wa.perguntar(waId, item, `1/${q.itens.filter((i) => !i.condicao).length}+`), item.texto);
  }

  async function responderQuestionario() {
    const q = QUESTIONARIOS[ctx.qid!];
    const item = q.itens[ctx.idx!];
    let valor: unknown;
    if (idInterativo?.startsWith(`q:${item.id}:`)) {
      const opId = idInterativo.split(":")[2];
      valor = item.opcoes?.find((o) => o.id === opId)?.valor;
    } else if (textoLivre) {
      valor = interpretar(item, textoLivre);
      if (valor === undefined && LLM_ATIVO) {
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
        return enviar(wa.botoes(waId, "Parece que essa pergunta ficou confusa. Quer ajuda de alguém da equipe?", [{ id: "humano", titulo: "Falar com a equipe" }]), "oferta humano");
      }
      const dica = item.tipo === "numero" ? `Responda só com o número${item.unidade ? ` em ${item.unidade}` : ""}.` : item.tipo === "multipla" ? "Responda com os números separados por vírgula." : "Toque em uma das opções.";
      return enviar(wa.perguntar(waId, item, dica), `reforço ${item.id}`);
    }

    const respostas = { ...(ctx.respostas ?? {}) };
    setCampo(respostas, item.campo, valor);
    await s.from("respostas_questionario").update({ respostas }).eq("id", ctx.resposta_id);
    const prox = proximoItem(q, ctx.idx!, respostas);
    if (prox >= 0) {
      await setEstado("questionario", { ...ctx, idx: prox, respostas, tentativas: 0 });
      const restantes = q.itens.slice(prox).filter((i) => condicaoOk(i, respostas)).length;
      return enviar(wa.perguntar(waId, q.itens[prox], `faltam ~${restantes}`), q.itens[prox].texto);
    }
    return concluirQuestionario(q.id, respostas);
  }

  async function concluirQuestionario(qid: string, respostas: Record<string, unknown>) {
    await s.from("respostas_questionario").update({ status: "concluido", concluido_em: new Date().toISOString() }).eq("id", ctx.resposta_id);

    if (qid === "triagem_inicial") {
      const r = avaliarInicial(respostas as unknown as Respostas);
      await s.from("respostas_questionario").update({ escores: r.escores }).eq("id", ctx.resposta_id);
      await s.from("medidas").insert({ paciente_id: pac.id, tipo: "peso", valor: respostas.peso_kg, unidade: "kg" });
      if (respostas.cintura_cm) await s.from("medidas").insert({ paciente_id: pac.id, tipo: "cintura", valor: respostas.cintura_cm, unidade: "cm" });
      const { data: av } = await s.from("avaliacoes").insert({
        paciente_id: pac.id, resposta_id: ctx.resposta_id, tipo: "inicial", versao_protocolo: r.versao_protocolo, imc: r.imc,
        rota: r.rota, prioridade: r.prioridade, nos: r.nos, flags: r.flags, escores: r.escores, cenarios: r.cenarios,
        sugestao_para_medico: r.sugestao_para_medico, plano_multidisciplinar: r.plano_multidisciplinar,
      }).select().single();
      await s.from("pacientes").update({ sexo: respostas.sexo }).eq("id", pac.id);

      const tipoTarefa = { urgencia: "urgencia", consulta_sincrona: "teleconsulta", revisao_assincrona: "revisao_assincrona", bloqueado: "revisao_assincrona", nao_elegivel: "revisao_assincrona" }[r.rota];
      await criarTarefa({ avaliacao_id: av.id, tipo: tipoTarefa, prioridade: r.prioridade, sla_ate: horasDepois(r.sla_horas),
        descricao: `Avaliação inicial: rota ${r.rota}, IMC ${r.imc}${r.flags.length ? `, flags: ${r.flags.map((f) => f.codigo).join(", ")}` : ""}` });

      const etapa = r.rota === "nao_elegivel" || r.rota === "bloqueado" ? "aguardando_medico" : r.rota === "consulta_sincrona" ? "consulta_agendada" : "aguardando_medico";
      await s.from("pacientes").update({ etapa }).eq("id", pac.id);
      await setEstado("aguardando_medico", {});

      // Nenhuma mensagem promete medicamento ou elegibilidade: quem decide é o médico (e a confirmação de não elegibilidade também passa por ele).
      const msg = r.rota === "consulta_sincrona"
        ? "Obrigado! Pelas suas respostas, o próximo passo é uma consulta por vídeo com um médico da equipe. Vamos te enviar opções de horário por aqui em até 24 horas."
        : r.rota === "urgencia"
        ? "Obrigado por responder. Uma pessoa da equipe vai falar com você agora. Se estiver em risco imediato, ligue 192 ou 188 (CVV)."
        : "Obrigado! Suas respostas foram enviadas para um médico da equipe, que vai revisar com atenção. Você recebe o retorno por aqui, em geral em até 24 horas. Enquanto isso, se tiver exames de sangue dos últimos 12 meses, pode mandar foto ou PDF aqui.";
      return enviar(wa.texto(waId, msg), msg);
    }

    if (qid === "seguimento_semanal") {
      const { data: prim } = await s.from("medidas").select("valor").eq("paciente_id", pac.id).eq("tipo", "peso").order("medido_em").limit(1).maybeSingle();
      await s.from("medidas").insert({ paciente_id: pac.id, tipo: "peso", valor: respostas.peso_kg, unidade: "kg" });
      if (respostas.humor_0_10 != null) await s.from("medidas").insert({ paciente_id: pac.id, tipo: "humor", valor: respostas.humor_0_10 });
      const inicio = pac.data_inicio_tratamento ? new Date(pac.data_inicio_tratamento) : new Date();
      const semanas = Math.max(1, Math.round((Date.now() - inicio.getTime()) / (7 * 86400000)));
      const { count: doses } = await s.from("doses").select("id", { count: "exact", head: true }).eq("paciente_id", pac.id);
      if (respostas.dose_aplicada) await s.from("doses").insert({ paciente_id: pac.id, dose_mg: 0, fonte: "checkin" }); // dose exata vem da receita vigente
      const ultimaPres = pac.ultima_presencial_em ? Math.round((Date.now() - new Date(pac.ultima_presencial_em).getTime()) / 86400000) : null;
      const rr = avaliarRetorno({
        peso_inicial_kg: Number(prim?.valor ?? respostas.peso_kg), peso_atual_kg: Number(respostas.peso_kg),
        semanas_tratamento: semanas, semanas_na_dose_eficaz: Math.max(0, semanas - 16), // aproximação até integrar a receita
        doses_previstas: semanas, doses_aplicadas: (doses ?? 0) + (respostas.dose_aplicada ? 1 : 0),
        eventos: (respostas.eventos as string[]) ?? [], dias_desde_ultima_presencial: ultimaPres,
      });
      for (const e of (respostas.eventos as string[]) ?? []) {
        const ev = EVENTOS[e]; if (!ev) continue;
        await s.from("eventos_adversos").insert({ paciente_id: pac.id, codigo: e, gravidade: ev.gravidade, conduta: ev.conduta, notificar_vigimed: ["grave", "sinal_alerta"].includes(ev.gravidade) });
      }
      await s.from("seguimentos").update({ status: "respondido", respondido_em: new Date().toISOString() }).eq("paciente_id", pac.id).eq("tipo", "checkin_semanal").eq("status", "enviado");
      await s.from("engajamento").insert({ paciente_id: pac.id, evento: "checkin_respondido", pontos: 10, metadata: { perda_pct: rr.perda_pct } });
      if (rr.rota !== "seguimento_automatico") {
        const pr = rr.acoes.reduce((p, a) => (["urgente", "alta", "normal", "baixa"].indexOf(a.prioridade) < ["urgente", "alta", "normal", "baixa"].indexOf(p) ? a.prioridade : p), "baixa" as string);
        await criarTarefa({ tipo: rr.rota === "urgencia" ? "urgencia" : "retorno", prioridade: pr, sla_ate: horasDepois(pr === "urgente" ? 0.25 : pr === "alta" ? 12 : 48), descricao: rr.acoes.map((a) => `${a.codigo}: ${a.descricao}`).join("\n") });
      }
      await setEstado("acompanhamento", {});
      const msg = rr.rota === "urgencia"
        ? "Obrigado. O que você relatou precisa de avaliação agora: não aplique a próxima dose e aguarde o contato da equipe, que já foi acionada. Se piorar, procure o pronto-socorro ou ligue 192."
        : `Check-in registrado! ${rr.perda_pct > 0 ? `Você já reduziu ${rr.perda_pct}% do peso inicial. ` : ""}${rr.acoes.some((a) => a.codigo.startsWith("EA_")) ? "A equipe vai olhar os sintomas que você relatou. " : ""}Lembre: proteína em todas as refeições e treino de força 2 a 3 vezes por semana ajudam a preservar a massa muscular.`;
      return enviar(wa.texto(waId, msg), msg);
    }
  }

  async function textoLivreForaDeQuestionario() {
    if (/^(check-?in|checkin)$/i.test(textoLivre) || idInterativo === "checkin") return iniciarQuestionario("seguimento_semanal");
    if (!textoLivre) return enviar(wa.texto(waId, "Recebi seu arquivo. Ele vai para o seu prontuário e a equipe será avisada."), "anexo");
    const resumo = `etapa=${pac.etapa}`;
    const c = await classificar(textoLivre, resumo);
    await s.from("interacoes_ia").insert({ conversa_id: conv.id, finalidade: "classificar_intencao", modelo: MODELO, entrada: textoLivre.slice(0, 500), saida: c });

    if (c.intencao === "duvida_servico" && c.resposta) return enviar(wa.botoes(waId, c.resposta, [{ id: "humano", titulo: "Falar com a equipe" }]), c.resposta, "ia");
    if (c.intencao === "check_in") return iniciarQuestionario("seguimento_semanal");
    if (c.intencao === "agendar") {
      await criarTarefa({ tipo: "teleconsulta", prioridade: "normal", sla_ate: horasDepois(24), descricao: `Pedido de consulta: ${c.resumo_para_equipe}` });
      return enviar(wa.texto(waId, "Pedido de consulta registrado. A equipe envia opções de horário por aqui."), "agendar");
    }
    const tipo = c.intencao === "efeito_colateral" ? "evento_adverso" : "escalonamento_conversa";
    await criarTarefa({ tipo, prioridade: c.intencao === "efeito_colateral" ? "alta" : "normal", sla_ate: horasDepois(c.intencao === "efeito_colateral" ? 4 : 8), descricao: c.resumo_para_equipe });
    const msg = c.intencao === "logistica_entrega"
      ? "Encaminhei sua pergunta sobre a entrega para o suporte, que responde por aqui."
      : "Encaminhei sua mensagem para a equipe clínica, que responde por aqui. Se for algo urgente (dor forte, vômitos que não param, desmaio), procure o pronto-socorro ou ligue 192.";
    return enviar(wa.texto(waId, msg), msg);
  }
}
