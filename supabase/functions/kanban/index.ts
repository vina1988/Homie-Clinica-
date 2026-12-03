/**
 * Kanban do funil (tratamento × engajamento).
 * POST { acao, ... } com header x-prototipo-token (protótipo) — na produção, trocar por JWT do profissional.
 *  listar                                   → cards (clinica.v_kanban)
 *  reengajar { paciente_id, texto? }        → mensagem de reengajamento no WhatsApp (template fora da janela de 24 h)
 *  mover     { paciente_id, para, motivo }  → muda a etapa (só pausado, encerrado, manutencao, em_tratamento), com motivo e trilha
 *  semear                                   → recria os pacientes de demonstração (com séries semanais)
 *  tarefas   { status? }                    → lista operacional (clinica.v_tarefas)
 *  concluir  { tarefa_id, resolucao }       → conclui tarefa operacional (não clínica) com registro
 *  serie     { paciente_id }                → série de peso, humor, doses, sintomas e marcos (gráfico da ficha)
 *  mensagens { paciente_id }                → histórico da conversa no WhatsApp
 *  responder { paciente_id, texto }         → mensagem da equipe ao paciente (dentro da janela de 24 h); quem responde assume a conversa
 *  conversas { incluir_teste?, canal? }     → caixa de conversas do WhatsApp (clinica.v_conversas), mais recentes primeiro
 *  ia_fila { incluir_teste? }                → saídas de IA aguardando validação humana (mais antigas primeiro)
 *  ia_validar { id, decisao, texto?, motivo? } → aprovar / editar (envia ao paciente) ou recusar; conduta médica só médico
 *  ia_politica                              → política por categoria, inventário de IA e indicadores de 90 dias
 *  ia_politica_salvar { categoria, modo, prazo_horas } → só diretor técnico; categorias "nunca libera" não aceitam direto
 *  conversa_modo { paciente_id, modo }      → "humano" (equipe assume) ou "ia" (devolve ao assistente e conclui a tarefa de conversa)
 *  respostas                                → base de respostas prontas (FAQ + modelos) com uso
 *  resposta_salvar { id, ...campos }         → cria/edita (editar texto aprovado volta para rascunho)
 *  resposta_status { id, status }            → aprovar / arquivar / voltar a rascunho (aprovação: médico; bloqueia pendências)
 *  resposta_usar { id, paciente_id? }        → registra uso de modelo pela equipe
 *  equipe                                    → profissionais por profissão e conferência de registro
  *  indicadores { canal?, coorte? }                  → painel de operação e desfecho clínico (clinica.indicadores)
 *  listar/tarefas aceitam { canal } para filtrar pela origem do paciente
 */
import { cobre, type Regra } from "../_shared/cobertura.ts";
import { duplicadoRecente, rotuloIA } from "../_shared/experiencia.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { exigir, eMedico } from "../_shared/acesso.ts";
import { tarefaUnica } from "../_shared/tarefas.ts";

const s = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: "clinica" }, auth: { persistSession: false } });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-prototipo-token, authorization, apikey", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const WA_TOKEN = Deno.env.get("WA_ACCESS_TOKEN") ?? "";
const PHONE_ID = Deno.env.get("WA_PHONE_NUMBER_ID") ?? "";
async function enviarWA(to: string, body: Record<string, unknown>) {
  if (!WA_TOKEN || to.startsWith("55000")) return { id: `sim-${crypto.randomUUID()}` };
  const r = await fetch(`https://graph.facebook.com/${Deno.env.get("WA_GRAPH_VERSION") ?? "v21.0"}/${PHONE_ID}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, ...body }),
  });
  const j = await r.json();
  return r.ok ? { id: j.messages?.[0]?.id } : { erro: JSON.stringify(j.error ?? j) };
}

const MOVIMENTOS_PERMITIDOS = ["pausado", "encerrado", "manutencao", "em_tratamento"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const b = await req.json().catch(() => ({}));
  const ex = await exigir(req, "kanban", String(b.acao ?? ""));
  if ("erro" in ex) return json({ erro: ex.erro }, ex.status);
  const prof = ex.ses.prof;

  try {
    if (b.acao === "listar") {
      let q = s.from("v_kanban").select("*").limit(500);
      if (!b.incluir_teste) q = q.eq("teste", false); // pacientes de teste (Simulador) ficam fora por padrão
      if (b.canal) q = q.eq("canal", b.canal); // filtro por origem do paciente (direto ou parceiro)
      const [{ data, error }, { data: canais }] = await Promise.all([q, s.from("canais").select("codigo, nome, tipo, ativo").order("tipo")]);
      if (error) return json({ erro: error.message }, 400);
      return json({ cards: data, canais });
    }

    if (b.acao === "cobertura_listar") {
      // Regras de entrega e pacientes que aguardam aviso; "agora_coberto" recalcula com as regras de hoje
      const [{ data: regras }, { data: espera }] = await Promise.all([
        s.from("cobertura_entrega").select("id, uf, cep_inicio, cep_fim, observacao, ativo, created_at").eq("ativo", true).order("uf"),
        s.from("pacientes").select("id, nome, cidade, uf, cep, etapa, aviso_entrega_desde, aviso_entrega_enviado_em").eq("teste", false).not("aviso_entrega_desde", "is", null).is("aviso_entrega_enviado_em", null).order("aviso_entrega_desde"),
      ]);
      return json({ regras, espera: (espera ?? []).map((p: any) => ({ ...p, agora_coberto: cobre((regras ?? []) as Regra[], p.cep, p.uf) })) });
    }
    if (b.acao === "cobertura_salvar") {
      const uf = String(b.uf ?? "").trim().toUpperCase(); if (!/^[A-Z]{2}$/.test(uf)) return json({ erro: "UF inválida (ex.: SP)" }, 400);
      const ci = b.cep_inicio ? String(b.cep_inicio).replace(/\D/g, "") : null, cf = b.cep_fim ? String(b.cep_fim).replace(/\D/g, "") : null;
      if ((ci === null) !== (cf === null) || (ci && (ci.length !== 8 || cf!.length !== 8 || ci > cf!))) return json({ erro: "Faixa de CEP inválida: informe início e fim com 8 números (início ≤ fim) ou deixe os dois vazios para o estado inteiro." }, 400);
      const { data, error } = await s.from("cobertura_entrega").insert({ uf, cep_inicio: ci, cep_fim: cf, observacao: b.observacao ? String(b.observacao).slice(0, 200) : null, criado_por: prof?.id ?? null }).select("id").single();
      if (error) return json({ erro: error.message }, 400);
      await s.from("auditoria").insert({ ator: prof?.id ?? null, acao: "COBERTURA_INCLUIDA", tabela: "cobertura_entrega", registro_id: data.id, dados: { uf, ci, cf } });
      return json({ ok: true });
    }
    if (b.acao === "cobertura_desativar") {
      const { error } = await s.from("cobertura_entrega").update({ ativo: false }).eq("id", b.id);
      if (error) return json({ erro: error.message }, 400);
      await s.from("auditoria").insert({ ator: prof?.id ?? null, acao: "COBERTURA_DESATIVADA", tabela: "cobertura_entrega", registro_id: b.id, dados: {} });
      return json({ ok: true });
    }
    if (b.acao === "cobertura_avisado") {
      const { error } = await s.from("pacientes").update({ aviso_entrega_enviado_em: new Date().toISOString(), fora_cobertura: false }).eq("id", b.paciente_id);
      if (error) return json({ erro: error.message }, 400);
      await s.from("auditoria").insert({ ator: prof?.id ?? null, acao: "AVISO_ENTREGA_REGISTRADO", tabela: "pacientes", registro_id: b.paciente_id, dados: {} });
      return json({ ok: true });
    }
    if (b.acao === "prontidao") {
      // O que ainda impede a equipe de operar: conteúdos sem aprovação, equipe, certificado, modelos da Meta e filas
      const conta = async (tab: string, filtro?: (q: any) => any) => { let q = s.from(tab).select("*", { count: "exact", head: true }); if (filtro) q = filtro(q); return (await q).count ?? 0; };
      const ESSENCIAIS = ["boas_vindas_tratamento", "lembrete_dose", "exames_pendentes", "receita_vencendo"];
      const [regras, profs, cert, cfgAg] = await Promise.all([
        s.from("regua_regras").select("id, nome, status, essencial"),
        s.from("profissionais").select("id, nome, papel, ativo"),
        s.from("certificados").select("titular, valido_ate, ativo, profissional_id").eq("ativo", true).is("removido_em", null),
        s.from("agendador_config").select("*").limit(1).maybeSingle(),
      ]);
      const agora = new Date().toISOString();
      // filas: só pacientes reais (os de teste ficam fora, como no restante do console)
      const { data: pTeste } = await s.from("pacientes").select("id").eq("teste", true);
      const idsTeste = (pTeste ?? []).map((p) => p.id);
      const semTeste = (q: any) => idsTeste.length ? q.not("paciente_id", "in", `(${idsTeste.join(",")})`) : q;
      const [faqAp, faqTot, bibAp, bibTot, contAp, contTot, exPend, slaEst, urg] = await Promise.all([
        conta("respostas_prontas", (q) => q.eq("tipo", "faq").eq("status", "aprovado")), conta("respostas_prontas", (q) => q.eq("tipo", "faq").neq("status", "arquivado")),
        conta("biblioteca", (q) => q.eq("status", "aprovado")), conta("biblioteca", (q) => q.neq("status", "arquivado")),
        conta("conteudos_educativos", (q) => q.eq("status", "aprovado")), conta("conteudos_educativos", (q) => q.neq("status", "arquivado")),
        conta("exames", (q) => semTeste(q.eq("status", "pendente_revisao"))),
        conta("tarefas", (q) => semTeste(q.in("status", ["aberta", "em_andamento"]).lt("sla_ate", agora))),
        conta("tarefas", (q) => semTeste(q.in("status", ["aberta", "em_andamento"]).eq("tipo", "urgencia"))),
      ]);
      const ativos = (profs.data ?? []).filter((p) => p.ativo);
      const simulacao = ativos.filter((p) => /simula|prot[oó]tipo/i.test(p.nome));
      const reais = ativos.filter((p) => !simulacao.includes(p));
      const certDT = (cert.data ?? []).find((c) => reais.some((p) => p.id === c.profissional_id && p.papel === "diretor_tecnico"));
      return json({
        regua: { essenciais: (regras.data ?? []).filter((r) => ESSENCIAIS.includes(r.id)).map((r) => ({ id: r.id, nome: r.nome, status: r.status })), aprovadas: (regras.data ?? []).filter((r) => r.status === "aprovada" && r.id !== "personalizado").length, total: (regras.data ?? []).filter((r) => r.id !== "personalizado").length },
        faq: { aprovadas: faqAp, total: faqTot }, biblioteca: { aprovados: bibAp, total: bibTot }, conteudos: { aprovados: contAp, total: contTot },
        equipe: { reais: reais.map((p) => ({ nome: p.nome, papel: p.papel })), simulacao: simulacao.map((p) => p.nome) },
        certificado: certDT ? { titular: certDT.titular, valido_ate: certDT.valido_ate } : null,
        modelos_meta: !!(cfgAg.data as Record<string, unknown> | null)?.templates_ativos,
        filas: { exames_para_conferir: exPend, sla_estourado: slaEst, urgencias: urg },
      });
    }
    if (b.acao === "reengajar") {
      const { data: p } = await s.from("pacientes").select("id, wa_id, nome").eq("id", b.paciente_id).single();
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", p!.id).single();
      const primeiro = (p!.nome ?? "").split(" ")[0] || "tudo bem";
      const texto = b.texto || `Oi, ${primeiro}! Sentimos sua falta por aqui. Como você está com o tratamento? Se algo estiver difícil (efeito colateral, rotina, custo), me conta que a equipe te ajuda.`;
      // "Sentimos sua falta" para quem falou com a gente há pouco soa robótico: reengajamento é para quem sumiu
      const horasDesde = conv?.ultima_entrada_em ? (Date.now() - new Date(conv.ultima_entrada_em).getTime()) / 3600000 : Infinity;
      if (!b.texto && horasDesde < 72) return json({ erro: `O paciente falou com a gente há ${Math.max(1, Math.round(horasDesde))} h. O reengajamento é para quem sumiu: responda pela conversa.` }, 409);
      if (await duplicadoRecente(s, conv!.id, texto, 3600)) return json({ erro: "Essa mensagem já foi enviada a este paciente na última hora." }, 409);
      const dentro = conv?.ultima_entrada_em && Date.now() - new Date(conv.ultima_entrada_em).getTime() < 23.5 * 3600 * 1000;
      const body = dentro
        ? { type: "interactive", interactive: { type: "button", body: { text: texto }, action: { buttons: [
            { type: "reply", reply: { id: "m:checkin", title: "Fazer check-in" } },
            { type: "reply", reply: { id: "humano", title: "Falar com a equipe" } },
            { type: "reply", reply: { id: "menu", title: "Menu" } }] } } }
        : { type: "template", template: { name: "reengajamento", language: { code: "pt_BR" } } };
      const r = await enviarWA(p!.wa_id, body);
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", wa_message_id: r.id, conteudo: dentro ? texto : "[template reengajamento]", payload: { to: p!.wa_id, ...body }, tipo: body.type });
      await s.from("engajamento").insert({ paciente_id: p!.id, evento: "reengajamento_enviado", pontos: 0, metadata: { via: "kanban", template: !dentro } });
      await tarefaUnica(s, { paciente_id: p!.id, tipo: "retorno", prioridade: "normal", sla_ate: new Date(Date.now() + 48 * 3600 * 1000).toISOString(), descricao: "Reengajamento enviado pelo Kanban: se não responder em 48 h, ligar." }, "Reengajamento enviado");
      return json({ ok: true, via: dentro ? "mensagem" : "template", erro: r.erro });
    }

    if (b.acao === "mover") {
      if (!MOVIMENTOS_PERMITIDOS.includes(b.para)) return json({ erro: "Este movimento é decidido pela jornada clínica (avaliação ou decisão médica), não pelo Kanban." }, 400);
      if (!b.motivo || String(b.motivo).trim().length < 5) return json({ erro: "Informe o motivo da mudança (fica na trilha de auditoria)." }, 400);
      const { data: p } = await s.from("pacientes").select("id, etapa").eq("id", b.paciente_id).single();
      if (b.para === "em_tratamento" && !["pausado", "manutencao"].includes(p!.etapa)) return json({ erro: "Só é possível retomar o tratamento de quem está pausado ou em manutenção." }, 400);
      await s.from("pacientes").update({ etapa: b.para }).eq("id", p!.id);
      await s.from("kanban_movimentos").insert({ paciente_id: p!.id, de: p!.etapa, para: b.para, motivo: b.motivo });
      await s.from("auditoria").insert({ acao: "KANBAN_MOVER", tabela: "pacientes", registro_id: p!.id, dados: { de: p!.etapa, para: b.para, motivo: b.motivo } });
      if (b.para === "encerrado") await s.from("seguimentos").update({ status: "cancelado" }).eq("paciente_id", p!.id).eq("status", "agendado");
      return json({ ok: true });
    }

    if (b.acao === "semear") {
      const { data, error } = await s.rpc("semear_demo_completo");
      return error ? json({ erro: error.message }, 400) : json({ ok: true, pacientes: data });
    }
    if (b.acao === "indicadores") {
      const { data, error } = await s.rpc("indicadores", { p_canal: b.canal || null, p_coorte: b.coorte || null });
      return error ? json({ erro: error.message }, 400) : json(data);
    }
    if (b.acao === "equipe") {
      const { data, error } = await s.from("v_equipe").select("*").order("papel").order("nome");
      return error ? json({ erro: error.message }, 400) : json({ equipe: data });
    }

    if (b.acao === "marcar_teste") { // só administrador da equipe; não apaga nada, só separa da operação
      const teste = !!b.teste;
      const { data: p } = await s.from("pacientes").select("id, wa_id").eq("id", b.paciente_id).single();
      if (!p) return json({ erro: "Paciente não encontrado" }, 404);
      if (!teste && String(p.wa_id).startsWith("55000")) return json({ erro: "Número fictício do Simulador é sempre paciente de teste." }, 400);
      await s.from("pacientes").update({ teste }).eq("id", p.id);
      await s.from("auditoria").insert({ ator: prof?.id ?? null, acao: teste ? "PACIENTE_MARCADO_TESTE" : "PACIENTE_DESMARCADO_TESTE", tabela: "pacientes", registro_id: p.id, dados: {} });
      return json({ ok: true, teste });
    }

    if (b.acao === "tarefas") {
      // abertas sempre; concluídas e canceladas só dos últimos 7 dias (o volume cresce e o limite não pode cortar as abertas)
      const desde = new Date(Date.now() - 7 * 86400000).toISOString();
      let q = s.from("v_tarefas").select("*").or(`status.in.(aberta,em_andamento),concluida_em.gte.${desde},created_at.gte.${desde}`).order("created_at", { ascending: false }).limit(2000);
      if (!b.incluir_teste) q = q.eq("teste", false);
      if (b.canal) q = q.eq("canal", b.canal);
      const { data, error } = await q;
      return error ? json({ erro: error.message }, 400) : json({ tarefas: data });
    }

    if (b.acao === "concluir") {
      const { data: t } = await s.from("tarefas").select("id, tipo, paciente_id").eq("id", b.tarefa_id).single();
      if (["revisao_assincrona", "teleconsulta"].includes(t!.tipo)) return json({ erro: "Esta tarefa é concluída pela decisão médica assinada, não por aqui." }, 400);
      if (!b.resolucao || String(b.resolucao).trim().length < 5) return json({ erro: "Descreva o que foi feito (fica no registro)." }, 400);
      await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString(), resolucao: { texto: b.resolucao } }).eq("id", t!.id);
      await s.from("auditoria").insert({ acao: "TAREFA_CONCLUIDA", tabela: "tarefas", registro_id: t!.id, dados: { resolucao: b.resolucao } });
      return json({ ok: true });
    }

    if (b.acao === "serie") {
      const { data, error } = await s.rpc("serie_paciente", { pid: b.paciente_id });
      return error ? json({ erro: error.message }, 400) : json(data);
    }

    if (b.acao === "mensagens") {
      const { data: conv } = await s.from("conversas").select("id, estado, modo, ultima_entrada_em").eq("paciente_id", b.paciente_id).maybeSingle();
      if (!conv) return json({ mensagens: [] });
      const { data: brutas } = await s.from("mensagens").select("direcao, autor, conteudo, payload, created_at").eq("conversa_id", conv.id).order("created_at", { ascending: false }).limit(1000);
      // Mensagens automáticas guardam um rótulo interno (ex.: "reforço scoff_4") usado contra repetição; o console mostra o texto que o paciente recebeu
      const visivel = (p: any): string | null => {
        if (!p || typeof p !== "object") return null;
        if (p.type === "text") return p.text?.body ?? null;
        if (p.type === "interactive") {
          const it = p.interactive ?? {}, corpo = it.body?.text ?? "";
          const ops = (it.action?.buttons ?? []).map((x: any) => x.reply?.title).concat(...(it.action?.sections ?? []).map((sec: any) => (sec.rows ?? []).map((r: any) => r.title))).filter(Boolean);
          return corpo + (ops.length ? `\n[${ops.join(" | ")}]` : "");
        }
        if (p.type === "template") return `Modelo da Meta: ${p.template?.name ?? ""}`;
        return null;
      };
      const data = (brutas ?? []).map(({ payload, ...m }: any) => {
        const v = m.direcao === "saida" ? visivel(payload) : null;
        return v && v !== m.conteudo ? { ...m, conteudo: v, rotulo: m.conteudo } : m;
      });
      return json({ conversa: conv, mensagens: (data ?? []).reverse() });
    }

    if (b.acao === "responder") {
      const texto = String(b.texto ?? "").trim();
      if (!texto) return json({ erro: "mensagem vazia" }, 400);
      const { data: p } = await s.from("pacientes").select("id, wa_id").eq("id", b.paciente_id).single();
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", p!.id).single();
      const dentro = conv?.ultima_entrada_em && Date.now() - new Date(conv.ultima_entrada_em).getTime() < 23.5 * 3600 * 1000;
      if (!dentro) return json({ erro: "Fora da janela de 24 h do WhatsApp: use o reengajamento (template aprovado)." }, 400);
      if (await duplicadoRecente(s, conv!.id, texto)) return json({ ok: true, duplicado: true });
      const r = await enviarWA(p!.wa_id, { type: "text", text: { body: texto } });
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto, payload: { type: "text", text: { body: texto } }, tipo: "text" });
      // Quem responde assume a conversa: o assistente para de responder até a equipe devolver
      if (b.assumir !== false) await s.from("conversas").update({ modo: "humano", profissional_atribuido: prof.id }).eq("id", conv!.id);
      return json({ ok: true, erro: r.erro });
    }

    // ---------- Qualidade do canal WhatsApp: indicadores, conversas sinalizadas e backlog de melhorias ----------
    if (b.acao === "canal_qualidade") {
      const [{ data: diario }, { data: sinalizadas }, { data: melhorias }] = await Promise.all([
        s.from("v_canal_qualidade").select("*").order("dia", { ascending: true }),
        s.from("v_canal_sinalizadas").select("*").order("gravidade", { ascending: false }).limit(100),
        s.from("canal_melhorias").select("*").order("status").order("created_at", { ascending: false }).limit(200),
      ]);
      const ordem: Record<string, number> = { em_andamento: 0, aberta: 1, feita: 2, descartada: 3 }, imp: Record<string, number> = { alto: 0, medio: 1, baixo: 2 };
      (melhorias ?? []).sort((a: { status: string; impacto: string }, z: { status: string; impacto: string }) => ordem[a.status] - ordem[z.status] || imp[a.impacto] - imp[z.impacto]);
      return json({ diario, sinalizadas, melhorias });
    }
    if (b.acao === "canal_melhoria_salvar") {
      const agora = new Date().toISOString();
      if (b.id) {
        const upd: Record<string, unknown> = { updated_at: agora };
        if (b.status) { if (!["aberta", "em_andamento", "feita", "descartada"].includes(b.status)) return json({ erro: "situação inválida" }, 400); upd.status = b.status; upd.feita_em = b.status === "feita" ? agora : null; }
        if (typeof b.resultado === "string" && b.resultado.trim()) upd.resultado = b.resultado.trim().slice(0, 1000);
        const { error } = await s.from("canal_melhorias").update(upd).eq("id", b.id);
        if (error) return json({ erro: error.message }, 400);
        await s.from("auditoria").insert({ ator: prof.id, acao: "CANAL_MELHORIA_ATUALIZADA", tabela: "canal_melhorias", registro_id: b.id, dados: upd });
        return json({ ok: true });
      }
      const titulo = String(b.titulo ?? "").trim(), problema = String(b.problema ?? "").trim();
      if (titulo.length < 4 || problema.length < 4) return json({ erro: "Preencha o título e o problema." }, 400);
      const { data, error } = await s.from("canal_melhorias").insert({ titulo: titulo.slice(0, 200), problema: problema.slice(0, 2000), proposta: String(b.proposta ?? "").trim().slice(0, 2000) || null,
        impacto: ["alto", "medio", "baixo"].includes(b.impacto) ? b.impacto : "medio", origem: ["conversa", "equipe", "indicador", "paciente", "revisao"].includes(b.origem) ? b.origem : "equipe", conversa_id: b.conversa_id || null, criado_por: prof.id }).select("id").single();
      if (error) return json({ erro: error.message }, 400);
      await s.from("auditoria").insert({ ator: prof.id, acao: "CANAL_MELHORIA_CRIADA", tabela: "canal_melhorias", registro_id: data.id, dados: { titulo } });
      return json({ ok: true, id: data.id });
    }

    // ---------- Governança de IA: fila de validação, política por categoria e inventário ----------
    if (b.acao === "ia_fila") {
      let q = s.from("v_ia_fila").select("*").order("prazo_ate", { ascending: true }).limit(200);
      if (!b.incluir_teste) q = q.eq("teste", false);
      const { data, error } = await q;
      if (error) return json({ erro: error.message }, 400);
      return json({ fila: data });
    }

    if (b.acao === "ia_validar") {
      const decisao = String(b.decisao ?? "");
      if (!["aprovar", "editar", "recusar"].includes(decisao)) return json({ erro: "decisão inválida" }, 400);
      const { data: it } = await s.from("ia_saidas").select("id, paciente_id, conversa_id, categoria, proposta, status").eq("id", b.id).single();
      if (!it) return json({ erro: "item não encontrado" }, 404);
      if (it.status !== "pendente") return json({ erro: "este item já foi validado" }, 409);
      if (it.categoria === "conduta_medica" && !eMedico(prof)) return json({ erro: "conduta médica: só um médico valida" }, 403);
      const agora = new Date().toISOString();
      // Sem mais pendências do paciente: fecha a tarefa de validação vencida, se houver
      const fecharTarefa = async () => {
        const { count } = await s.from("ia_saidas").select("id", { count: "exact", head: true }).eq("paciente_id", it.paciente_id).eq("status", "pendente");
        if (!count) await s.from("tarefas").update({ status: "concluida", concluida_em: agora, resolucao: { por: prof.id, como: "fila de validação de IA zerada" } })
          .eq("paciente_id", it.paciente_id).eq("tipo", "validacao_ia").in("status", ["aberta", "em_andamento"]);
      };
      if (decisao === "recusar") {
        await s.from("ia_saidas").update({ status: "recusada", motivo_recusa: String(b.motivo ?? "").slice(0, 500) || null, validado_por: prof.id, validado_em: agora }).eq("id", it.id).eq("status", "pendente");
        await s.from("auditoria").insert({ ator: prof.id, acao: "IA_SAIDA_RECUSADA", tabela: "ia_saidas", registro_id: it.id, dados: { motivo: b.motivo ?? null } });
        await fecharTarefa();
        return json({ ok: true });
      }
      const texto = decisao === "editar" ? String(b.texto ?? "").trim() : it.proposta;
      if (!texto) return json({ erro: "mensagem vazia" }, 400);
      const { data: p } = await s.from("pacientes").select("wa_id").eq("id", it.paciente_id).single();
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", it.paciente_id).single();
      const dentro = conv?.ultima_entrada_em && Date.now() - new Date(conv.ultima_entrada_em).getTime() < 23.5 * 3600 * 1000;
      if (!dentro) return json({ erro: "Fora da janela de 24 h do WhatsApp: recuse este item e use o reengajamento (modelo aprovado)." }, 400);
      // Trava contra validação dupla: só segue quem conseguir mudar de pendente para aprovada/editada
      const status = decisao === "editar" && texto !== it.proposta ? "editada" : "aprovada";
      const { data: mudou } = await s.from("ia_saidas").update({ status, final: texto, validado_por: prof.id, validado_em: agora }).eq("id", it.id).eq("status", "pendente").select("id");
      if (!mudou?.length) return json({ erro: "este item já foi validado por outra pessoa" }, 409);
      const r = await enviarWA(p!.wa_id, { type: "text", text: { body: rotuloIA(texto, true) } });
      await s.from("ia_saidas").update({ enviado_em: r.erro ? null : agora, envio_erro: r.erro ?? null, wa_message_id: r.id ?? null }).eq("id", it.id);
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "ia", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto, tipo: "text",
        payload: { type: "text", text: { body: texto }, ia_saida_id: it.id, validado_por: prof.id, status_validacao: status } });
      await fecharTarefa();
      return json({ ok: true, status, erro: r.erro });
    }

    if (b.acao === "ia_politica") {
      const [{ data: pol }, { data: sis }, { data: stats }] = await Promise.all([
        s.from("ia_politica").select("*").order("nunca_libera").order("categoria"),
        s.from("ia_sistemas").select("*").order("risco").order("nome"),
        s.from("ia_saidas").select("categoria, status").gte("created_at", new Date(Date.now() - 90 * 864e5).toISOString()).limit(5000),
      ]);
      // Indicadores por categoria (90 dias): base para destravar por critério
      const ind: Record<string, { total: number; aprovadas: number; editadas: number; recusadas: number; diretas: number }> = {};
      for (const r of stats ?? []) {
        const k = (ind[r.categoria] ??= { total: 0, aprovadas: 0, editadas: 0, recusadas: 0, diretas: 0 });
        k.total++;
        if (r.status === "aprovada") k.aprovadas++; else if (r.status === "editada") k.editadas++; else if (r.status === "recusada") k.recusadas++; else if (r.status === "direta") k.diretas++;
      }
      return json({ politica: pol, sistemas: sis, indicadores: ind });
    }

    if (b.acao === "ia_politica_salvar") {
      if (prof.papel !== "diretor_tecnico") return json({ erro: "só o diretor técnico altera a política de IA" }, 403);
      const { data: atual } = await s.from("ia_politica").select("*").eq("categoria", b.categoria).single();
      if (!atual) return json({ erro: "categoria não encontrada" }, 404);
      const modo = String(b.modo ?? atual.modo);
      if (!["direto", "validacao", "humano"].includes(modo)) return json({ erro: "modo inválido" }, 400);
      if (atual.nunca_libera && modo === "direto") return json({ erro: "esta categoria nunca libera envio direto" }, 400);
      const prazo = b.prazo_horas != null ? Number(b.prazo_horas) : Number(atual.prazo_horas);
      if (!(prazo >= 0 && prazo <= 72)) return json({ erro: "prazo entre 0 e 72 horas" }, 400);
      const { error } = await s.from("ia_politica").update({ modo, prazo_horas: prazo, updated_by: prof.id, updated_at: new Date().toISOString() }).eq("categoria", b.categoria);
      if (error) return json({ erro: error.message }, 400);
      await s.from("auditoria").insert({ ator: prof.id, acao: "IA_POLITICA_ALTERADA", tabela: "ia_politica", dados: { categoria: b.categoria, de: { modo: atual.modo, prazo_horas: atual.prazo_horas }, para: { modo, prazo_horas: prazo } } });
      return json({ ok: true });
    }

    if (b.acao === "conversas") {
      let q = s.from("v_conversas").select("*").order("ultima_em", { ascending: false, nullsFirst: false }).limit(300);
      if (!b.incluir_teste) q = q.eq("teste", false);
      if (b.canal) q = q.eq("canal", b.canal);
      const { data, error } = await q;
      if (error) return json({ erro: error.message }, 400);
      return json({ conversas: data });
    }

    if (b.acao === "conversa_modo") {
      if (!["ia", "humano"].includes(b.modo)) return json({ erro: "modo inválido" }, 400);
      await s.from("conversas").update({ modo: b.modo, profissional_atribuido: b.modo === "humano" ? prof.id : null, ...(b.modo === "ia" ? { estado: "acompanhamento" } : {}) }).eq("paciente_id", b.paciente_id);
      if (b.modo === "ia") await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString(), resolucao: { por: prof.id, como: "conversa devolvida ao assistente" } }).eq("paciente_id", b.paciente_id).eq("tipo", "escalonamento_conversa").in("status", ["aberta", "em_andamento"]);
      await s.from("auditoria").insert({ ator: prof.id, acao: b.modo === "humano" ? "CONVERSA_ASSUMIDA" : "CONVERSA_DEVOLVIDA", tabela: "conversas", dados: { paciente_id: b.paciente_id } });
      return json({ ok: true });
    }
    if (b.acao === "respostas") {
      const { data, error } = await s.from("v_respostas").select("*").order("categoria").order("id");
      return error ? json({ erro: error.message }, 400) : json({ respostas: data });
    }
    if (b.acao === "resposta_salvar") {
      const campos = ["tipo", "categoria", "volume", "titulo", "pergunta", "palavras_chave", "texto", "canal", "clinico", "observacao", "escopo"];
      const reg: Record<string, unknown> = { id: String(b.id || "").trim() };
      for (const c of campos) if (b[c] !== undefined) reg[c] = b[c];
      if (!/^[a-z0-9_]{3,40}$/.test(reg.id as string)) return json({ erro: "id inválido (use letras minúsculas, números e _)" }, 400);
      if (!reg.texto || String(reg.texto).trim().length < 10) return json({ erro: "texto muito curto" }, 400);
      const { error } = await s.from("respostas_prontas").upsert(reg);
      if (error) return json({ erro: error.message }, 400);
      await s.from("auditoria").insert({ acao: "RESPOSTA_SALVA", tabela: "respostas_prontas", dados: { id: reg.id } });
      return json({ ok: true });
    }
    if (b.acao === "resposta_status") {
      if (!["aprovado", "arquivado", "rascunho"].includes(b.status)) return json({ erro: "status inválido" }, 400);
      const upd: Record<string, unknown> = { status: b.status };
      if (b.status === "aprovado") Object.assign(upd, { aprovado_por: prof?.id ?? null, aprovado_em: new Date().toISOString() });
      const { error } = await s.from("respostas_prontas").update(upd).eq("id", b.id);
      if (error) return json({ erro: error.message.includes("A DEFINIR") ? "Preencha os campos [A DEFINIR] antes de aprovar." : error.message }, 400);
      await s.from("auditoria").insert({ acao: "RESPOSTA_STATUS", tabela: "respostas_prontas", dados: { id: b.id, status: b.status, profissional: prof.id } });
      return json({ ok: true });
    }
    if (b.acao === "resposta_usar") {
      await s.from("respostas_usos").insert({ resposta_id: b.id, paciente_id: b.paciente_id ?? null, canal: "equipe" });
      return json({ ok: true });
    }
    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    return json({ erro: String((e as Error)?.message ?? e) }, 500);
  }
});
