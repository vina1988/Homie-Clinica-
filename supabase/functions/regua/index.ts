/**
 * Régua de contatos (console). POST { acao, ... } com login do profissional.
 *  listar                                   → regras, limites e resultado de 30 dias por regra   [seguimento: ver]
 *  regra_status { id, status }              → aprovar / desligar / voltar a rascunho (diretor técnico)
 *  regra_salvar { id, mensagem, parametros?}→ editar texto e parâmetros; regra aprovada volta a rascunho [protocolo: administrar]
 *  config_salvar { max_dia, max_semana, hora_inicio, hora_fim }                                  [protocolo: administrar]
 *  envios_paciente { paciente_id }          → histórico de contatos de um paciente               [seguimento: ver]
 */
import { db, json, cors } from "../_shared/db.ts";
import { autenticar, pode } from "../_shared/acesso.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const ses = await autenticar(req);
  if (!ses) return json({ erro: "não autorizado" }, 401);
  const b = await req.json().catch(() => ({}));
  const s = db();
  const souDT = ses.prototipo || ses.prof.papel === "diretor_tecnico";
  const audit = (acao: string, dados: unknown) => s.from("auditoria").insert({ acao, tabela: "regua_regras", dados: { ...(dados as object), profissional: ses.prof.id } });

  if (b.acao === "listar") {
    if (!pode(ses, ["seguimento", "ver"])) return json({ erro: "sem permissão: seguimento (ver)" }, 403);
    const desde = new Date(Date.now() - 30 * 86400000).toISOString();
    const [{ data: regras }, { data: cfg }, { data: env }] = await Promise.all([
      s.from("regua_regras").select("*").order("ordem"),
      s.from("regua_config").select("*").eq("id", 1).single(),
      s.from("regua_envios").select("regra_id, status").gte("criado_em", desde),
    ]);
    const met: Record<string, Record<string, number>> = {};
    for (const e of env ?? []) { met[e.regra_id] ??= {}; met[e.regra_id][e.status] = (met[e.regra_id][e.status] ?? 0) + 1; }
    return json({ regras, config: cfg, metricas: met, pode_aprovar: souDT, pode_editar: pode(ses, ["protocolo", "administrar"]) });
  }
  if (b.acao === "regra_status") {
    if (!souDT) return json({ erro: "só o diretor técnico aprova ou desliga regras" }, 403);
    if (!["aprovada", "desligada", "rascunho"].includes(b.status)) return json({ erro: "status inválido" }, 400);
    await s.from("regua_regras").update({ status: b.status, ...(b.status === "aprovada" ? { aprovado_por: ses.prof.id, aprovado_em: new Date().toISOString() } : {}) }).eq("id", b.id);
    await audit("REGUA_STATUS", { id: b.id, status: b.status });
    return json({ ok: true });
  }
  if (b.acao === "regra_salvar") {
    if (!pode(ses, ["protocolo", "administrar"])) return json({ erro: "sem permissão: protocolo (administrar)" }, 403);
    const msg = String(b.mensagem ?? "").trim();
    if (msg.length < 10 || msg.length > 1000) return json({ erro: "mensagem entre 10 e 1000 caracteres" }, 400);
    const upd: Record<string, unknown> = { mensagem: msg, status: "rascunho", aprovado_por: null, aprovado_em: null };
    if (b.parametros && typeof b.parametros === "object") upd.parametros = b.parametros;
    await s.from("regua_regras").update(upd).eq("id", b.id);
    await audit("REGUA_EDITADA", { id: b.id });
    return json({ ok: true, aviso: "Regra editada volta para rascunho até nova aprovação." });
  }
  if (b.acao === "config_salvar") {
    if (!pode(ses, ["protocolo", "administrar"])) return json({ erro: "sem permissão: protocolo (administrar)" }, 403);
    const n = (v: unknown, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v))));
    const c = { max_dia: n(b.max_dia, 0, 5), max_semana: n(b.max_semana, 0, 21), hora_inicio: n(b.hora_inicio, 6, 12), hora_fim: n(b.hora_fim, 14, 22), atualizado_por: ses.prof.id, atualizado_em: new Date().toISOString() };
    if (c.hora_fim <= c.hora_inicio) return json({ erro: "horário inválido" }, 400);
    await s.from("regua_config").update(c).eq("id", 1);
    await audit("REGUA_CONFIG", c);
    return json({ ok: true });
  }
  // ---------- por paciente (aba "Contatos" da ficha) ----------
  if (b.acao === "paciente") {
    if (!pode(ses, ["seguimento", "ver"])) return json({ erro: "sem permissão: seguimento (ver)" }, 403);
    const pid = b.paciente_id;
    const [{ data: regras }, { data: ovs }, { data: pers }, { data: env }, { data: cfg }, { data: pac }] = await Promise.all([
      s.from("regua_regras").select("id, nome, descricao, gatilho, parametros, mensagem, prioridade, essencial, status").neq("id", "personalizado").order("ordem"),
      s.from("regua_paciente").select("*").eq("paciente_id", pid),
      s.from("regua_personalizados").select("*").eq("paciente_id", pid).order("proximo_envio"),
      s.from("regua_envios").select("regra_id, chave, status, motivo, criado_em, enviado_em, respondido_em, texto").eq("paciente_id", pid).order("criado_em", { ascending: false }).limit(40),
      s.from("regua_config").select("max_dia, max_semana, hora_inicio, hora_fim, templates_ativos").eq("id", 1).single(),
      s.from("pacientes").select("optout_proativo, optout_em, regua_max_dia, regua_max_semana").eq("id", pid).single(),
    ]);
    return json({ regras, ajustes: ovs ?? [], personalizados: pers ?? [], envios: env ?? [], config: cfg, paciente: pac, pode_editar: pode(ses, ["seguimento", "editar"]), pode_decidir: pode(ses, ["seguimento", "decidir"]) });
  }
  if (b.acao === "paciente_regra") {
    if (!pode(ses, ["seguimento", "editar"])) return json({ erro: "sem permissão: seguimento (editar)" }, 403);
    const { data: r } = await s.from("regua_regras").select("essencial").eq("id", b.regra_id).single();
    if (!r) return json({ erro: "regra não encontrada" }, 404);
    if (b.limpar) { await s.from("regua_paciente").delete().eq("paciente_id", b.paciente_id).eq("regra_id", b.regra_id); await audit("REGUA_PACIENTE_PADRAO", { paciente_id: b.paciente_id, regra_id: b.regra_id }); return json({ ok: true }); }
    if (b.ativo === false && r.essencial && !pode(ses, ["seguimento", "decidir"])) return json({ erro: "desligar um contato essencial (clínico) é decisão do médico" }, 403);
    const just = String(b.justificativa ?? "").trim();
    if (just.length < 5) return json({ erro: "informe o motivo do ajuste" }, 400);
    const msg = b.mensagem ? String(b.mensagem).trim() : null;
    if (msg && (msg.length < 10 || msg.length > 1000)) return json({ erro: "mensagem entre 10 e 1000 caracteres" }, 400);
    const up = await s.from("regua_paciente").upsert({ paciente_id: b.paciente_id, regra_id: b.regra_id, ativo: b.ativo === false ? false : null, parametros: b.parametros ?? null, mensagem: msg, justificativa: just, definido_por: ses.prof.id, definido_em: new Date().toISOString() });
    if (up.error) return json({ erro: "não foi possível salvar: " + up.error.message }, 400);
    await audit("REGUA_PACIENTE", { paciente_id: b.paciente_id, regra_id: b.regra_id, ativo: b.ativo, parametros: b.parametros ?? null, mensagem_propria: !!msg });
    return json({ ok: true });
  }
  if (b.acao === "paciente_limites") {
    if (!pode(ses, ["seguimento", "editar"])) return json({ erro: "sem permissão: seguimento (editar)" }, 403);
    const n = (v: unknown, max: number) => v === "" || v == null ? null : Math.min(max, Math.max(0, Math.round(Number(v))));
    const upd: Record<string, unknown> = { regua_max_dia: n(b.max_dia, 5), regua_max_semana: n(b.max_semana, 21) };
    if (typeof b.optout === "boolean") Object.assign(upd, { optout_proativo: b.optout, optout_em: b.optout ? new Date().toISOString() : null });
    await s.from("pacientes").update(upd).eq("id", b.paciente_id);
    await audit("REGUA_PACIENTE_LIMITES", { paciente_id: b.paciente_id, ...upd });
    return json({ ok: true });
  }
  if (b.acao === "personalizado_salvar") {
    if (!pode(ses, ["conversa", "editar"]) || !pode(ses, ["seguimento", "editar"])) return json({ erro: "sem permissão para agendar contatos" }, 403);
    const msg = String(b.mensagem ?? "").trim(); const quando = new Date(b.enviar_em);
    if (msg.length < 5 || msg.length > 1000) return json({ erro: "mensagem entre 5 e 1000 caracteres" }, 400);
    if (isNaN(+quando)) return json({ erro: "data inválida" }, 400);
    const rec = b.recorrencia_dias ? Math.min(90, Math.max(1, Math.round(Number(b.recorrencia_dias)))) : null;
    const { error } = await s.from("regua_personalizados").insert({ paciente_id: b.paciente_id, mensagem: msg, proximo_envio: quando.toISOString(), recorrencia_dias: rec, fim_em: b.fim_em ? new Date(b.fim_em).toISOString() : null, criado_por: ses.prof.id });
    if (error) return json({ erro: error.message }, 400);
    await audit("REGUA_PERSONALIZADO", { paciente_id: b.paciente_id, recorrencia_dias: rec });
    return json({ ok: true });
  }
  if (b.acao === "personalizado_remover") {
    if (!pode(ses, ["seguimento", "editar"])) return json({ erro: "sem permissão: seguimento (editar)" }, 403);
    await s.from("regua_personalizados").update({ ativo: false }).eq("id", b.id).eq("paciente_id", b.paciente_id);
    await audit("REGUA_PERSONALIZADO_REMOVIDO", { id: b.id });
    return json({ ok: true });
  }
  if (b.acao === "envios_paciente") {
    if (!pode(ses, ["seguimento", "ver"])) return json({ erro: "sem permissão: seguimento (ver)" }, 403);
    const { data } = await s.from("regua_envios").select("regra_id, chave, status, motivo, criado_em, enviado_em, respondido_em").eq("paciente_id", b.paciente_id).order("criado_em", { ascending: false }).limit(50);
    return json({ envios: data ?? [] });
  }
  return json({ erro: "ação desconhecida" }, 400);
});
