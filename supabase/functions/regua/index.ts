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
  if (b.acao === "envios_paciente") {
    if (!pode(ses, ["seguimento", "ver"])) return json({ erro: "sem permissão: seguimento (ver)" }, 403);
    const { data } = await s.from("regua_envios").select("regra_id, chave, status, motivo, criado_em, enviado_em, respondido_em").eq("paciente_id", b.paciente_id).order("criado_em", { ascending: false }).limit(50);
    return json({ envios: data ?? [] });
  }
  return json({ erro: "ação desconhecida" }, 400);
});
