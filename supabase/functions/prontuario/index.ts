/**
 * Prontuário no console: histórico estruturado, exames (conferência), arquivos com links assinados, fotos e bloqueio a pedido do titular.
 * POST { acao, ... } — protótipo: x-prototipo-token; produção: JWT do profissional.
 *  ficha        { paciente_id }                                   → histórico, exames, arquivos (links de 10 min), atendimentos
 *  historico_salvar { id?, paciente_id, tipo, descricao, codigo?, status? }
 *  upload_url   { paciente_id, tipo, mime }                       → link assinado para enviar o arquivo direto ao armazenamento
 *  arquivo_registrar { paciente_id, tipo, caminho, mime, bytes?, angulo? } → registra; exame → extração por IA; balança → leitura
 *  exame_salvar { id?, paciente_id, codigo?, exame, valor, unidade?, referencia?, data_coleta?, status? } → lança ou confere (recalcula alerta)
 *  exame_extrair { arquivo_id }                                   → roda de novo a extração por IA
 *  bloquear     { paciente_id, motivo }                           → pedido do titular (LGPD art. 18): para o tratamento, conserva o prontuário
 */
import { db, json, cors, profissionalDaRequisicao } from "../_shared/db.ts";
import { BUCKET, extrairExames, verificarBalanca, avaliarExame, EXAMES_REF } from "../_shared/prontuario.ts";
import { LLM_ATIVO } from "../_shared/llm.ts";

let TOKEN = Deno.env.get("PROTOTIPO_TOKEN") ?? "";
async function autorizado(req: Request) {
  const prof = await profissionalDaRequisicao(req).catch(() => null);
  if (prof) return prof;
  const s = db();
  if (!TOKEN) TOKEN = (await s.from("prototipo_config").select("token").eq("id", 1).maybeSingle()).data?.token ?? "";
  if (!TOKEN || req.headers.get("x-prototipo-token") !== TOKEN) return null;
  return (await s.from("profissionais").select("*").eq("nome", "Médico Protótipo (simulação)").maybeSingle()).data;
}
const TIPOS = ["exame", "foto_progresso", "foto_balanca", "documento"];
const MIMES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const prof = await autorizado(req);
  if (!prof) return json({ erro: "não autorizado" }, 401);
  const b = await req.json().catch(() => ({}));
  const s = db();
  const audit = (acao: string, registro_id: string | null, dados: unknown) => s.from("auditoria").insert({ ator: null, acao, tabela: "prontuario", registro_id, dados: { ...dados as object, profissional: prof.id } });
  try {
    if (b.acao === "ficha") {
      const pid = b.paciente_id;
      const [h, e, a, at] = await Promise.all([
        s.from("historico").select("*").eq("paciente_id", pid).order("tipo").order("created_at"),
        s.from("exames").select("*").eq("paciente_id", pid).order("data_coleta", { ascending: false, nullsFirst: true }).order("created_at", { ascending: false }),
        s.from("arquivos").select("*").eq("paciente_id", pid).is("excluido_em", null).order("created_at", { ascending: false }),
        s.from("atendimentos").select("id, modalidade, dominio, hipoteses, cid10, conduta, orientacoes, assinado_em, created_at, profissionais(nome)").eq("paciente_id", pid).order("created_at", { ascending: false }),
      ]);
      const arquivos = await Promise.all((a.data ?? []).map(async (x) => ({ ...x, url: (await s.storage.from(BUCKET).createSignedUrl(x.caminho, 600)).data?.signedUrl ?? null })));
      await audit("PRONTUARIO_ACESSO", pid, { arquivos: arquivos.length });   // acesso a dado sensível fica registrado
      return json({ historico: h.data, exames: e.data, arquivos, atendimentos: at.data, catalogo: Object.fromEntries(Object.entries(EXAMES_REF).map(([k, v]) => [k, { nome: v.nome, unidade: v.unidade, min: v.min, max: v.max }])), ia_ativa: LLM_ATIVO });
    }
    if (b.acao === "historico_salvar") {
      if (!b.descricao || !b.tipo) return json({ erro: "tipo e descrição são obrigatórios" }, 400);
      const reg = { paciente_id: b.paciente_id, tipo: b.tipo, descricao: b.descricao, codigo: b.codigo || null, status: b.status ?? "ativo", fonte: "medico", registrado_por: prof.id, atualizado_em: new Date().toISOString() };
      const r = b.id ? await s.from("historico").update(reg).eq("id", b.id).select().single() : await s.from("historico").insert(reg).select().single();
      if (r.error) return json({ erro: r.error.message }, 400);
      await audit("HISTORICO_SALVO", b.paciente_id, { id: r.data.id, status: reg.status });
      return json({ ok: true, item: r.data });
    }
    if (b.acao === "upload_url") {
      if (!TIPOS.includes(b.tipo) || !MIMES[b.mime]) return json({ erro: "tipo ou formato não aceito (JPG, PNG, WEBP ou PDF)" }, 400);
      const caminho = `${b.paciente_id}/${b.tipo}/${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID()}.${MIMES[b.mime]}`;
      const { data, error } = await s.storage.from(BUCKET).createSignedUploadUrl(caminho);
      return error ? json({ erro: error.message }, 400) : json({ caminho, url: data.signedUrl, token: data.token });
    }
    if (b.acao === "arquivo_registrar") {
      const { data: arq, error } = await s.from("arquivos").insert({ paciente_id: b.paciente_id, tipo: b.tipo, caminho: b.caminho, mime: b.mime, bytes: b.bytes ?? 0, origem: "console", enviado_por: prof.id, metadados: b.angulo ? { angulo: b.angulo } : {} }).select().single();
      if (error) return json({ erro: error.message }, 400);
      let resultado: unknown = null;
      if (arq.tipo === "exame") resultado = await extrairExames(s, arq);
      if (arq.tipo === "foto_balanca") resultado = await verificarBalanca(s, arq);
      return json({ ok: true, arquivo: arq, resultado });
    }
    if (b.acao === "exame_salvar") {
      const valor = b.valor === "" || b.valor == null ? null : Number(String(b.valor).replace(",", "."));
      const av = avaliarExame(b.codigo || null, valor);
      const reg = { paciente_id: b.paciente_id, exame: b.exame || (b.codigo ? EXAMES_REF[b.codigo]?.nome : null), codigo: b.codigo || null, valor, unidade: b.unidade || (b.codigo ? EXAMES_REF[b.codigo]?.unidade : null),
        referencia: b.referencia ?? null, data_coleta: b.data_coleta || null, status: b.status ?? "confirmado", fora_faixa: av.fora_faixa, alerta: av.alerta, revisado_por: prof.id, revisado_em: new Date().toISOString() };
      if (!reg.exame) return json({ erro: "informe o exame" }, 400);
      const r = b.id ? await s.from("exames").update(reg).eq("id", b.id).select().single() : await s.from("exames").insert({ ...reg, origem: "manual" }).select().single();
      if (r.error) return json({ erro: r.error.message }, 400);
      if (av.alerta && reg.status === "confirmado") await s.from("tarefas").insert({ paciente_id: b.paciente_id, tipo: "retorno", prioridade: /pancreatite|gravidez|hipoglicemia/i.test(av.alerta) ? "urgente" : "alta", sla_ate: new Date(Date.now() + 12 * 3600e3).toISOString(), descricao: `Exame com alerta: ${reg.exame} = ${valor} ${reg.unidade ?? ""} — ${av.alerta}` });
      await audit("EXAME_SALVO", b.paciente_id, { id: r.data.id, status: reg.status });
      return json({ ok: true, exame: r.data });
    }
    if (b.acao === "exame_extrair") {
      const { data: arq } = await s.from("arquivos").select("*").eq("id", b.arquivo_id).single();
      return json(await extrairExames(s, arq!));
    }
    if (b.acao === "bloquear") {
      if (!b.motivo || String(b.motivo).trim().length < 10) return json({ erro: "descreva o pedido do titular (mín. 10 caracteres)" }, 400);
      const { error } = await s.rpc("bloquear_tratamento", { pid: b.paciente_id, motivo: b.motivo });
      return error ? json({ erro: error.message }, 400) : json({ ok: true });
    }
    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    console.error(e);
    return json({ erro: String((e as Error)?.message ?? e) }, 500);
  }
});
