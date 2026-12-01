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
 *  conversa_modo { paciente_id, modo }      → "humano" (equipe assume) ou "ia" (devolve ao assistente e conclui a tarefa de conversa)
 *  respostas                                → base de respostas prontas (FAQ + modelos) com uso
 *  resposta_salvar { id, ...campos }         → cria/edita (editar texto aprovado volta para rascunho)
 *  resposta_status { id, status }            → aprovar / arquivar / voltar a rascunho (aprovação: médico; bloqueia pendências)
 *  resposta_usar { id, paciente_id? }        → registra uso de modelo pela equipe
 *  equipe                                    → profissionais por profissão e conferência de registro
  *  indicadores { canal?, coorte? }                  → painel de operação e desfecho clínico (clinica.indicadores)
 *  listar/tarefas aceitam { canal } para filtrar pela origem do paciente
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { exigir } from "../_shared/acesso.ts";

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

    if (b.acao === "reengajar") {
      const { data: p } = await s.from("pacientes").select("id, wa_id, nome").eq("id", b.paciente_id).single();
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", p!.id).single();
      const primeiro = (p!.nome ?? "").split(" ")[0] || "tudo bem";
      const texto = b.texto || `Oi, ${primeiro}! Sentimos sua falta por aqui. Como você está com o tratamento? Se algo estiver difícil (efeito colateral, rotina, custo), me conta que a equipe te ajuda.`;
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
      await s.from("tarefas").insert({ paciente_id: p!.id, tipo: "retorno", prioridade: "normal", sla_ate: new Date(Date.now() + 48 * 3600 * 1000).toISOString(), descricao: "Reengajamento enviado pelo Kanban: se não responder em 48 h, ligar." });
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
      let q = s.from("v_tarefas").select("*").limit(1000);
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
      const { data } = await s.from("mensagens").select("direcao, autor, conteudo, created_at").eq("conversa_id", conv.id).order("created_at", { ascending: false }).limit(60);
      return json({ conversa: conv, mensagens: (data ?? []).reverse() });
    }

    if (b.acao === "responder") {
      const texto = String(b.texto ?? "").trim();
      if (!texto) return json({ erro: "mensagem vazia" }, 400);
      const { data: p } = await s.from("pacientes").select("id, wa_id").eq("id", b.paciente_id).single();
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", p!.id).single();
      const dentro = conv?.ultima_entrada_em && Date.now() - new Date(conv.ultima_entrada_em).getTime() < 23.5 * 3600 * 1000;
      if (!dentro) return json({ erro: "Fora da janela de 24 h do WhatsApp: use o reengajamento (template aprovado)." }, 400);
      const r = await enviarWA(p!.wa_id, { type: "text", text: { body: texto } });
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto, payload: { type: "text", text: { body: texto } }, tipo: "text" });
      // Quem responde assume a conversa: o assistente para de responder até a equipe devolver
      if (b.assumir !== false) await s.from("conversas").update({ modo: "humano", profissional_atribuido: prof.id }).eq("id", conv!.id);
      return json({ ok: true, erro: r.erro });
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
