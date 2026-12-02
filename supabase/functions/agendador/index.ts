/**
 * Agendador (chamado por pg_cron a cada 15 min). Envia check-ins, lembretes e reengajamento;
 * marca não respostas; acompanha a consulta presencial quando indicada pelo médico ou pedida pelo paciente (Lei 14.510/2022).
 * Protegido por CRON_SECRET (header x-cron-secret).
 */
import { db, json, horasDepois } from "../_shared/db.ts";
import * as wa from "../_shared/whatsapp.ts";
import { lembretesDevidos, quandoExtenso } from "../_shared/agenda.ts";
import { configAgenda, emailConsulta, linkSala, identProf } from "../_shared/teleconsulta.ts";
import { decidir, ordenar, dataLocal, diaSemanaLocal, semanaISO, diaDeTratamento, noDia, plato, type Regra, type Config, type Devido } from "../_shared/regua.ts";
import { rodadaRecorrente } from "../_shared/rastreio.ts";
import { prazoEquipe } from "../_shared/experiencia.ts";

const TEMPLATES: Record<string, { nome: string; texto: string }> = {
  checkin_semanal: { nome: "checkin_semanal", texto: "Oi! Hora do seu check-in semanal (1 minuto). Vamos?" },
  presencial: { nome: "lembrete_presencial", texto: "O médico indicou uma consulta presencial no seu acompanhamento. Vamos agendar?" },
  renovacao_receita: { nome: "renovacao_receita", texto: "Sua receita vence em breve. Para renovar, o médico precisa revisar seu acompanhamento. Podemos fazer agora?" },
  reengajamento: { nome: "reengajamento", texto: "Sentimos sua falta no check-in. Está tudo bem com o tratamento? Responda aqui, mesmo que seja só um \"oi\"." },
  conteudo_educativo: { nome: "conteudo_educativo", texto: "Dica da equipe: proteína em todas as refeições e treino de força ajudam a manter a massa muscular durante a perda de peso." },
};

Deno.serve(async (req) => {
  const s = db();
  // Segredo do agendamento: variável CRON_SECRET ou o token gerado no banco (clinica.agendador_config), sem passar por pessoas
  const recebido = req.headers.get("x-cron-secret") ?? "";
  const esperado = Deno.env.get("CRON_SECRET") || (await s.from("agendador_config").select("token").eq("id", 1).maybeSingle()).data?.token;
  if (!esperado || recebido !== esperado) return json({ erro: "não autorizado" }, 401);
  const agora = new Date().toISOString();
  const relatorio = { silencios: 0, enviados: 0, sem_resposta: 0, presenciais: 0, sla: 0, regua: { novos: 0, enviados: 0, aguardando_janela: 0, limite: 0, expirados: 0 } };
  const { data: cfgRow } = await s.from("regua_config").select("*").eq("id", 1).maybeSingle();
  const cfg: Config = { max_dia: 1, max_semana: 3, hora_inicio: 8, hora_fim: 20, fuso: "America/Sao_Paulo", templates_ativos: false, ...(cfgRow ?? {}) };

  // 0) Vigia de silêncio: mensagem sem resposta automática há mais de 3 min → aviso ao paciente e equipe assume
  await vigiaSilencio(s, relatorio);

  // 1) Envios devidos
  const { data: devidos } = await s.from("seguimentos").select("*, pacientes(wa_id, etapa)").eq("status", "agendado").lte("agendado_para", agora).limit(200);
  for (const seg of devidos ?? []) {
    const pac = seg.pacientes; if (!pac || ["encerrado", "pausado"].includes(pac.etapa)) { await s.from("seguimentos").update({ status: "cancelado" }).eq("id", seg.id); continue; }
    const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em, modo").eq("paciente_id", seg.paciente_id).single();
    const t = TEMPLATES[seg.tipo] ?? TEMPLATES.conteudo_educativo;
    if (!wa.dentroJanela24h(conv?.ultima_entrada_em) && !cfg.templates_ativos) continue; // sem pagamento na Meta: espera o paciente abrir a janela
    const r = wa.dentroJanela24h(conv?.ultima_entrada_em)
      ? (seg.tipo === "checkin_semanal" ? await wa.botoes(pac.wa_id, t.texto, [{ id: "checkin", titulo: "Fazer check-in" }, { id: "humano", titulo: "Falar com a equipe" }]) : await wa.texto(pac.wa_id, t.texto))
      : await wa.template(pac.wa_id, seg.template_wa ?? t.nome);
    await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: t.texto });
    await s.from("seguimentos").update({ status: r.erro ? "agendado" : "enviado", enviado_em: agora, tentativas: seg.tentativas + 1 }).eq("id", seg.id);
    if (!r.erro) relatorio.enviados++;
    // Próximo check-in semanal
    if (seg.tipo === "checkin_semanal" && !r.erro) {
      await s.from("seguimentos").insert({ paciente_id: seg.paciente_id, tipo: "checkin_semanal", agendado_para: new Date(new Date(seg.agendado_para).getTime() + 7 * 86400000).toISOString(), questionario_id: "seguimento_semanal" });
    }
  }

  // 2) Sem resposta em 48 h → reengajamento; 2 seguidos → tarefa para a equipe (retenção)
  const limite = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const { data: pendentes } = await s.from("seguimentos").select("id, paciente_id").eq("status", "enviado").eq("tipo", "checkin_semanal").lte("enviado_em", limite);
  for (const p of pendentes ?? []) {
    await s.from("seguimentos").update({ status: "sem_resposta" }).eq("id", p.id);
    relatorio.sem_resposta++;
    const { count } = await s.from("seguimentos").select("id", { count: "exact", head: true }).eq("paciente_id", p.paciente_id).eq("status", "sem_resposta").gte("enviado_em", new Date(Date.now() - 21 * 86400000).toISOString());
    if ((count ?? 0) >= 2) {
      await s.from("tarefas").insert({ paciente_id: p.paciente_id, tipo: "retorno", prioridade: "normal", sla_ate: horasDepois(24), descricao: "Retenção: 2 check-ins sem resposta em 3 semanas. Contato ativo (risco de abandono; ABESO cita 54% em 1 ano)." });
    } else {
      await s.from("seguimentos").insert({ paciente_id: p.paciente_id, tipo: "reengajamento", agendado_para: agora });
    }
  }

  // 3) Presencial indicada pelo médico (Lei 14.510/2022, art. 26-C) e ainda não registrada → lembrete e tarefa
  const { data: ind } = await s.from("pacientes").select("id").eq("presencial_indicada", true).in("etapa", ["em_tratamento", "manutencao", "pausado"]);
  for (const p of ind ?? []) {
    const { data: aberta } = await s.from("tarefas").select("id").eq("paciente_id", p.id).eq("tipo", "presencial").in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle();
    if (!aberta) {
      await s.from("tarefas").insert({ paciente_id: p.id, tipo: "presencial", prioridade: "normal", sla_ate: horasDepois(72), descricao: "Atendimento presencial indicado pelo médico: agendar." });
      await s.from("seguimentos").insert({ paciente_id: p.id, tipo: "presencial", agendado_para: agora });
      relatorio.presenciais++;
    }
  }

  // 4) SLA estourado em urgência → reabre como urgente e registra (alerta externo a configurar: Slack/e-mail)
  const { data: estouradas } = await s.from("tarefas").select("id, tipo").in("status", ["aberta"]).lt("sla_ate", agora).eq("prioridade", "urgente");
  relatorio.sla = estouradas?.length ?? 0;
  if (relatorio.sla) console.warn("SLA urgente estourado", estouradas);

  // 5) Régua de contatos (touchpoints)
  try { await regua(s, cfg, relatorio.regua); } catch (e) { console.error("regua", e); }

  // 6) Teleconsultas: lembretes (e-mail agora; WhatsApp quando lembrete_whatsapp for ligado) e consulta sem início
  const consultas = { lembretes_email: 0, lembretes_whatsapp: 0, sem_inicio: 0 };
  try { await lembretesConsultas(s, consultas); } catch (e) { console.error("consultas", e); }

  // 7) Validação de IA: item pendente com prazo vencido vira tarefa (uma aberta por paciente)
  const ia = { vencidas: 0 };
  try { ia.vencidas = await validacaoVencida(s); } catch (e) { console.error("validacao_ia", e); }

  return json({ ...relatorio, consultas, ia });
});

// deno-lint-ignore no-explicit-any
async function validacaoVencida(s: any): Promise<number> {
  const { data: venc } = await s.from("ia_saidas").select("paciente_id, categoria").eq("status", "pendente").lt("prazo_ate", new Date().toISOString()).limit(200);
  const porPaciente = new Map<string, string[]>();
  for (const v of venc ?? []) porPaciente.set(v.paciente_id, [...(porPaciente.get(v.paciente_id) ?? []), v.categoria]);
  let n = 0;
  for (const [pid, cats] of porPaciente) {
    const { data: aberta } = await s.from("tarefas").select("id").eq("paciente_id", pid).eq("tipo", "validacao_ia").in("status", ["aberta", "em_andamento"]).limit(1).maybeSingle();
    if (aberta) continue;
    await s.from("tarefas").insert({ paciente_id: pid, tipo: "validacao_ia", prioridade: "alta", sla_ate: new Date(Date.now() + 3600_000).toISOString(),
      descricao: `Resposta da IA aguardando validação além do prazo (${[...new Set(cats)].join(", ")}). Valide em Validação de IA; o paciente está esperando.` });
    n++;
  }
  return n;
}

// deno-lint-ignore no-explicit-any
async function regua(s: any, cfg: Config, rel: Record<string, number>) {
  const agora = new Date(), iso = agora.toISOString();
  const { data: regras } = await s.from("regua_regras").select("*").eq("status", "aprovada");
  if (!regras?.length) return;
  const porGatilho = (g: string) => (regras as Regra[]).filter((r) => r.gatilho === g);
  const devidos: (Devido & { texto?: string; personalizado_id?: string })[] = [];
  // Personalização por paciente (aba "Contatos" da ficha): regra desligada, parâmetros e texto próprios
  const { data: ovs } = await s.from("regua_paciente").select("paciente_id, regra_id, ativo, parametros, mensagem");
  const ov = new Map<string, { ativo: boolean | null; parametros: Record<string, unknown> | null; mensagem: string | null }>((ovs ?? []).map((o: { paciente_id: string; regra_id: string }) => [`${o.paciente_id}|${o.regra_id}`, o as never]));
  const par = (r: Regra, pid: string) => ({ ...r.parametros, ...(ov.get(`${pid}|${r.id}`)?.parametros ?? {}) }) as Record<string, unknown>;
  const add = (r: Regra, paciente_id: string, chave: string) => { if (ov.get(`${paciente_id}|${r.id}`)?.ativo === false) return; devidos.push({ regra: r, paciente_id, chave }); };
  const ativos = ["em_tratamento", "manutencao"];
  const { data: pacs } = await s.from("pacientes").select("id, etapa, data_inicio_tratamento").in("etapa", ["aguardando_medico", "consulta_agendada", "em_tratamento", "manutencao"]);
  const ids = (pacs ?? []).map((p: { id: string }) => p.id);
  if (!ids.length) return;

  if (porGatilho("receita_emitida").length || porGatilho("dia_aplicacao").length || porGatilho("receita_vencendo").length) {
    const { data: rxs } = await s.from("receitas").select("id, paciente_id, esquema, validade_dias, emitida_em, created_at, status").in("paciente_id", ids).neq("status", "cancelada").order("created_at", { ascending: false });
    const ultima = new Map<string, Record<string, unknown>>(); for (const r of rxs ?? []) if (!ultima.has(r.paciente_id)) ultima.set(r.paciente_id, r);
    for (const [pid, rx] of ultima) {
      const emitida = new Date(String(rx.emitida_em ?? rx.created_at));
      const dias = (+agora - +emitida) / 86400000;
      for (const r of porGatilho("receita_emitida")) if (dias <= 3) add(r, pid, `rx:${rx.id}`);
      const dia = (rx.esquema as Record<string, string> | null)?.dia_aplicacao;
      for (const r of porGatilho("dia_aplicacao")) if (dia && dia.toLowerCase() === diaSemanaLocal(agora, cfg.fuso).toLowerCase()) add(r, pid, `dose:${dataLocal(agora, cfg.fuso)}`);
      for (const r of porGatilho("receita_vencendo")) { const falta = Number(rx.validade_dias ?? 90) - dias, alvo = Number(par(r, pid).dias ?? 7); if (falta <= alvo && falta >= alvo - 2) add(r, pid, `rxv:${rx.id}`); }
    }
  }
  for (const r of porGatilho("plano_nao_aberto")) {
    const { data } = await s.from("planos_terapeuticos").select("id, paciente_id").eq("status", "publicado").is("visto_em", null).lte("publicado_em", new Date(+agora - Number(r.parametros.horas ?? 72) * 3600000).toISOString());
    for (const p of data ?? []) add(r, p.paciente_id, `plano:${p.id}`); // horas por paciente: usa o padrão da regra
  }
  for (const r of porGatilho("exames_pendentes")) {
    const { data: avs } = await s.from("avaliacoes").select("id, paciente_id, created_at").in("paciente_id", ids).contains("salvaguardas_bloqueantes", ["exames_antes_da_receita"]).gte("created_at", new Date(+agora - 10 * 86400000).toISOString());
    for (const a of avs ?? []) {
      const { count } = await s.from("arquivos").select("id", { count: "exact", head: true }).eq("paciente_id", a.paciente_id).eq("tipo", "exame");
      if (count) continue;
      const d = Math.floor((+agora - +new Date(a.created_at)) / 86400000);
      for (const alvo of (par(r, a.paciente_id).dias_lista as number[] | undefined) ?? [2, 7]) if (noDia(d, alvo, 1)) add(r, a.paciente_id, `exames:${a.id}:d${alvo}`);
    }
  }
  for (const p of (pacs ?? []).filter((x: { etapa: string }) => ativos.includes(x.etapa))) {
    const d = diaDeTratamento(p.data_inicio_tratamento, agora);
    for (const r of porGatilho("semana_tratamento")) { const dias = Number(par(r, p.id).dias); if (noDia(d, dias)) add(r, p.id, `d${dias}`); }
    for (const r of porGatilho("rastreio_periodico")) { const q = par(r, p.id); const k = d === null ? null : rodadaRecorrente(d, Number(q.inicio ?? 7), Number(q.a_cada ?? 28)); if (k !== null) add(r, p.id, `rastreio:${k}`); }
    if (porGatilho("plato_peso").length) {
      const { data: pesos } = await s.from("medidas").select("valor, medido_em").eq("paciente_id", p.id).eq("tipo", "peso").gte("medido_em", new Date(+agora - 35 * 86400000).toISOString()).order("medido_em");
      for (const r of porGatilho("plato_peso")) { const q = par(r, p.id); if (plato(pesos ?? [], agora, Number(q.semanas ?? 4), Number(q.variacao_pct ?? 0.5))) add(r, p.id, `plato:${semanaISO(agora)}`); }
    }
    for (const r of porGatilho("dica_semanal")) add(r, p.id, `dica:${semanaISO(agora)}`);
  }

  // Contatos personalizados (escritos pela equipe para um paciente, com data e recorrência)
  const rPers = (regras as Regra[]).find((r) => r.id === "personalizado");
  if (rPers) {
    const { data: pers } = await s.from("regua_personalizados").select("*").eq("ativo", true).lte("proximo_envio", iso);
    for (const pz of pers ?? []) {
      devidos.push({ regra: rPers, paciente_id: pz.paciente_id, chave: `p:${pz.id}:${pz.proximo_envio}`, texto: pz.mensagem, personalizado_id: pz.id });
      const prox = pz.recorrencia_dias ? new Date(+new Date(pz.proximo_envio) + pz.recorrencia_dias * 86400000) : null;
      await s.from("regua_personalizados").update(prox && (!pz.fim_em || prox <= new Date(pz.fim_em)) ? { proximo_envio: prox.toISOString() } : { ativo: false }).eq("id", pz.id);
    }
  }

  // Grava os devidos (a chave impede repetição) e cria as tarefas da equipe no momento em que o contato nasce
  for (const d of devidos) {
    const { data: novo } = await s.from("regua_envios").upsert({ regra_id: d.regra.id, paciente_id: d.paciente_id, chave: d.chave, status: "pendente", expira_em: new Date(+agora + d.regra.validade_horas * 3600000).toISOString(), texto: d.texto ?? null, personalizado_id: d.personalizado_id ?? null }, { onConflict: "paciente_id,regra_id,chave", ignoreDuplicates: true }).select("id");
    if (novo?.length) {
      rel.novos++;
      const t = (d.regra as unknown as { cria_tarefa?: { tipo: string; prioridade: string; descricao: string } }).cria_tarefa;
      if (t) await s.from("tarefas").insert({ paciente_id: d.paciente_id, tipo: t.tipo, prioridade: t.prioridade, sla_ate: horasDepois(48), descricao: t.descricao });
    }
  }

  // Expira o que passou da validade
  const { data: exp } = await s.from("regua_envios").update({ status: "expirado", motivo: "passou da validade sem conseguir enviar" }).in("status", ["pendente", "aguardando_janela"]).lt("expira_em", iso).select("id");
  rel.expirados += exp?.length ?? 0;

  // Fila: no máximo 1 contato por paciente por rodada, o mais prioritário
  const { data: fila } = await s.from("regua_envios").select("id, regra_id, paciente_id, chave, texto").in("status", ["pendente", "aguardando_janela"]).gte("expira_em", iso).limit(500);
  const regraPorId = new Map((regras as (Regra & Record<string, unknown>)[]).map((r) => [r.id, r]));
  const porPaciente = new Map<string, { id: string; regra: Regra & Record<string, unknown>; texto: string | null }[]>();
  for (const f of fila ?? []) { const r = regraPorId.get(f.regra_id); if (!r) continue; (porPaciente.get(f.paciente_id) ?? porPaciente.set(f.paciente_id, []).get(f.paciente_id)!).push({ id: f.id, regra: r, texto: f.texto }); }
  const iniDia = new Date(`${dataLocal(agora, cfg.fuso)}T00:00:00-03:00`).toISOString(), iniSemana = new Date(+agora - 7 * 86400000).toISOString();
  for (const [pid, itens] of porPaciente) {
    const ord = ordenar(itens.map((i) => ({ regra: i.regra, paciente_id: pid, chave: i.id })));
    const alvo = ord[0], item = itens.find((i) => i.id === alvo.chave)!;
    const [{ data: pac }, { data: conv }, { count: hoje }, { count: semana }] = await Promise.all([
      s.from("pacientes").select("wa_id, etapa, optout_proativo, regua_max_dia, regua_max_semana").eq("id", pid).single(),
      s.from("conversas").select("id, ultima_entrada_em, modo, estado").eq("paciente_id", pid).single(),
      s.from("regua_envios").select("id", { count: "exact", head: true }).eq("paciente_id", pid).in("status", ["enviado", "respondido"]).gte("enviado_em", iniDia),
      s.from("regua_envios").select("id", { count: "exact", head: true }).eq("paciente_id", pid).in("status", ["enviado", "respondido"]).gte("enviado_em", iniSemana),
    ]);
    if (!pac || !conv || ["encerrado", "pausado"].includes(pac.etapa)) continue;
    if (conv.estado === "questionario" || conv.modo === "humano") continue; // não interrompe questionário nem atendimento humano
    const cfgP = { ...cfg, ...(pac.regua_max_dia != null ? { max_dia: pac.regua_max_dia } : {}), ...(pac.regua_max_semana != null ? { max_semana: pac.regua_max_semana } : {}) };
    const dec = decidir(item.regra, { agora, cfg: cfgP, optout: !!pac.optout_proativo, enviadosHoje: hoje ?? 0, enviadosSemana: semana ?? 0, janelaAberta: wa.dentroJanela24h(conv.ultima_entrada_em) });
    if (dec.acao === "descartar") { await s.from("regua_envios").update({ status: dec.status, motivo: dec.motivo }).eq("id", item.id); if (dec.status === "limite") rel.limite++; continue; }
    if (dec.acao === "esperar") { await s.from("regua_envios").update({ status: dec.status, motivo: dec.motivo }).eq("id", item.id); if (dec.status === "aguardando_janela") rel.aguardando_janela++; continue; }
    let texto = item.texto ?? ov.get(`${pid}|${item.regra.id}`)?.mensagem ?? String(item.regra.mensagem);
    const botoes = (item.regra.botoes as { id: string; titulo: string }[]) ?? [];
    if (item.regra.gatilho === "dica_semanal") {
      const { data: cont } = await s.from("conteudos_educativos").select("titulo, url, fonte").eq("status", "aprovado");
      if (!cont?.length) { await s.from("regua_envios").update({ status: "expirado", motivo: "sem conteúdo aprovado" }).eq("id", item.id); continue; }
      const c = cont[Number(semanaISO(agora).slice(-2)) % cont.length];
      texto = `${texto} *${c.titulo}* (${c.fonte})\n${c.url}`;
    }
    const dentro = wa.dentroJanela24h(conv.ultima_entrada_em);
    const r = dentro ? (botoes.length ? await wa.botoes(pac.wa_id, texto, botoes.slice(0, 3)) : await wa.texto(pac.wa_id, texto)) : await wa.template(pac.wa_id, String(item.regra.modelo_wa ?? "conteudo_educativo"));
    await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: texto });
    await s.from("regua_envios").update(r.erro ? { status: "erro", motivo: String(r.erro).slice(0, 300) } : { status: "enviado", enviado_em: iso, wa_message_id: r.id, motivo: null }).eq("id", item.id);
    if (!r.erro) rel.enviados++;
  }
}

// deno-lint-ignore no-explicit-any
async function lembretesConsultas(s: any, rel: Record<string, number>) {
  const agora = new Date(), cfg = await configAgenda(s);
  const { data: ags } = await s.from("agendamentos").select("*").in("status", ["marcado", "confirmado", "em_andamento"])
    .gte("inicio", new Date(agora.getTime() - 3 * 3600000).toISOString()).lte("inicio", new Date(agora.getTime() + 27 * 3600000).toISOString()).limit(500);
  for (const ag of ags ?? []) {
    const lem: Record<string, unknown> = { ...(ag.lembretes ?? {}) };
    const [{ data: pac }, { data: pr }, { data: conv }] = await Promise.all([
      s.from("pacientes").select("id, nome, email, wa_id").eq("id", ag.paciente_id).single(),
      s.from("profissionais").select("nome, conselho, registro, uf").eq("id", ag.profissional_id).single(),
      s.from("conversas").select("id, ultima_entrada_em, estado").eq("paciente_id", ag.paciente_id).maybeSingle(),
    ]);
    if (ag.status !== "em_andamento") {
      for (const tipo of lembretesDevidos(new Date(ag.inicio), agora, lem, cfg)) {
        lem[tipo] = agora.toISOString();
        // E-mail: véspera e link (o lembrete de 1 h fica só para o WhatsApp)
        if (cfg.lembrete_email && tipo !== "h1" && pac?.email) {
          const r = await emailConsulta(s, tipo === "vespera" ? "vespera" : "link", ag, pac, pr);
          lem[`email_${tipo}`] = r.status; rel.lembretes_email++;
        }
        if (cfg.lembrete_whatsapp && pac?.wa_id) {
          const quando = quandoExtenso(new Date(ag.inicio));
          const janela = wa.dentroJanela24h(conv?.ultima_entrada_em);
          let r: { id?: string; erro?: string } | null = null, texto = "";
          if (tipo === "vespera") {
            texto = `Lembrete: sua consulta por vídeo com ${identProf(pr)} é ${quando}. Você confirma?`;
            r = janela ? await wa.botoes(pac.wa_id, texto, [{ id: `ag:ok:${ag.id}`, titulo: "Confirmo" }, { id: `ag:r:${ag.id}`, titulo: "Remarcar" }, { id: `ag:x:${ag.id}`, titulo: "Cancelar" }])
              : await wa.template(pac.wa_id, "consulta_lembrete_vespera", [String(pac.nome ?? "").split(" ")[0] || "Olá", quando]);
          } else if (tipo === "h1") {
            texto = `Sua consulta começa em 1 hora (${quando.split("às ")[1]}). A sala abre 10 minutos antes.`;
            r = janela ? await wa.texto(pac.wa_id, texto) : await wa.template(pac.wa_id, "consulta_lembrete_1h", [quando.split("às ")[1]]);
          } else {
            texto = "A sala da sua consulta já está aberta. Toque no botão para entrar:";
            r = janela ? await wa.ctaUrl(pac.wa_id, texto, "Entrar na consulta", linkSala(ag.token))
              : await wa.template(pac.wa_id, "consulta_link", [linkSala(ag.token)]);
          }
          lem[`wa_${tipo}`] = r?.erro ? "erro" : "enviado"; rel.lembretes_whatsapp++;
          if (conv && r?.id) await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: texto });
        }
      }
    }
    // Passou a tolerância e o profissional não entrou: tarefa para a equipe (uma vez)
    if (!lem.alerta_sem_inicio && !ag.profissional_entrou_em && +agora > +new Date(ag.inicio) + cfg.tolerancia_falta_min * 60000) {
      lem.alerta_sem_inicio = agora.toISOString(); rel.sem_inicio++;
      await s.from("tarefas").insert({ paciente_id: ag.paciente_id, tipo: "teleconsulta", dominio: ag.dominio, prioridade: "alta", sla_ate: horasDepois(1),
        descricao: `Teleconsulta de ${quandoExtenso(new Date(ag.inicio))} não foi iniciada pelo profissional${ag.paciente_entrou_em ? " (o paciente entrou na sala)" : ""}. Verificar e remarcar.` });
    }
    if (JSON.stringify(lem) !== JSON.stringify(ag.lembretes ?? {})) await s.from("agendamentos").update({ lembretes: lem }).eq("id", ag.id);
  }
}

// deno-lint-ignore no-explicit-any
async function vigiaSilencio(s: any, rel: { silencios: number }) {
  const desde = new Date(Date.now() - 3 * 3600000).toISOString(), ate = new Date(Date.now() - 3 * 60000).toISOString();
  const { data: convs } = await s.from("conversas").select("id, paciente_id, ultima_entrada_em, pacientes(wa_id)").eq("modo", "ia").gte("ultima_entrada_em", desde).lte("ultima_entrada_em", ate).limit(200);
  for (const c of convs ?? []) {
    const { data: us } = await s.from("mensagens").select("created_at").eq("conversa_id", c.id).eq("direcao", "saida").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (us && +new Date(us.created_at) >= +new Date(c.ultima_entrada_em) - 1000) continue;
    const wa_id = c.pacientes?.wa_id; if (!wa_id) continue;
    const t = `Desculpe a demora! Sua mensagem chegou e já pedi para alguém da equipe te responder por aqui ${prazoEquipe()}.`;
    const r = await wa.texto(wa_id, t);
    await s.from("mensagens").insert({ conversa_id: c.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: t });
    await s.from("conversas").update({ modo: "humano" }).eq("id", c.id);
    await s.from("tarefas").insert({ paciente_id: c.paciente_id, tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(1), descricao: "Silêncio detectado: mensagem do paciente ficou sem resposta automática por mais de 3 min. Assumir a conversa e avisar a tecnologia." });
    rel.silencios++;
  }
}
