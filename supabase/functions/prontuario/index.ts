/**
 * Prontuário no console: histórico estruturado, exames (conferência), arquivos com links assinados, fotos e bloqueio a pedido do titular.
 * POST { acao, ... } — protótipo: x-prototipo-token; produção: JWT do profissional.
 *  ficha        { paciente_id }                                   → histórico, exames, arquivos (links de 10 min), atendimentos
 *  historico_salvar { id?, paciente_id, tipo, descricao, codigo?, status? }
 *  upload_url   { paciente_id, tipo, mime }                       → link assinado para enviar o arquivo direto ao armazenamento
 *  arquivo_conteudo { id } → o próprio arquivo (sem link assinado), com auditoria ARQUIVO_ABERTO
 *  arquivo_registrar { paciente_id, tipo, caminho, mime, bytes?, angulo? } → registra; exame → extração por IA; balança → leitura
 *  exame_salvar { id?, paciente_id, codigo?, exame, valor, unidade?, referencia?, data_coleta?, status? } → lança ou confere (recalcula alerta)
 *  exames_confirmar_lote { paciente_id, ids }                   → confirma de uma vez os valores conferidos
 *  exames_interpretar { paciente_id }                             → IA interpreta o conjunto para a jornada (fica pendente do médico)
 *  exames_interpretacao_validar { id, status, nota? }             → médico valida ou recusa
 *  exame_extrair { arquivo_id }                                   → roda de novo a extração por IA
 *  bloquear     { paciente_id, motivo }                           → pedido do titular (LGPD art. 18): para o tratamento, conserva o prontuário
 *  prescricao   { paciente_id }                                   → dados da receita, pendências, sugestão (parecer/decisão), receitas, catálogo
 *  dados_salvar { paciente_id, cpf?, data_nascimento?, cep?, ... } → edita dados com validação
 *  cep          { cep }                                           → consulta ViaCEP
 *  pedir_dados  { paciente_id }                                   → inicia a coleta pelo WhatsApp
 *  item         { apresentacao_id, dose_mg, semanas, paciente_id } → posologia, quantidade, bloqueios e pacote (Memed/Mevo)
 *  receita_registrar { paciente_id, receita_id?, plataforma, codigo?, link?, numero_sncr?, apresentacao_id, dose_mg, semanas }
 *  receita_enviar { receita_id }                                  → envia o link pelo WhatsApp da clínica
 *  pedir_exames { paciente_id }                                   → pede os exames basais pelo WhatsApp (janela de 24 h)
 *  excecao_solicitar { paciente_id, tipo, item, justificativa, mitigacao?, validade_dias? } → pede exceção ao líder clínico
 *  excecao_decidir { id, decisao, nota? }                         → líder clínico aprova ou nega (quem pede não aprova)
 *  excecao_cancelar { id } · excecoes_log { status? }             → cancelar a própria; log de exceções
 *  desvios      { paciente_id }                                   → desvios do padrão ouro da última avaliação + salvaguardas e pendências
 *  salvaguarda_marcar { avaliacao_id, salvaguarda, observacao? }  → médico confirma salvaguarda (justificativa: mín. 40 caracteres)
 *  tcle_enviar  { paciente_id }                                   → envia o TCLE de uso fora da bula pelo WhatsApp (aceite em botão)
 */
import { buscarCid, normalizarCid, acharCid, FONTE_CID } from "../_shared/cid10.ts";
import { duplicadoRecente } from "../_shared/experiencia.ts";
import { db, json, cors, binario } from "../_shared/db.ts";
import { exigir, eMedico } from "../_shared/acesso.ts";
import { BUCKET, extrairExames, verificarBalanca, classificarExame, EXAMES_REF, SISTEMA_INTERPRETACAO } from "../_shared/prontuario.ts";
import { gerarJSON, MODELO_CLINICO, LLM_ATIVO } from "../_shared/llm.ts";
import { faltantes, validarCPF, normalizarNascimento, normalizarCEP, buscarCEP, APRESENTACOES, POLITICA_PADRAO, montarItem, pacote, apresentacaoPara, validarSNCR } from "../_shared/receita.ts";
import * as wa from "../_shared/whatsapp.ts";
import { pendenciasReceita, checarDoseFlex, SALVAGUARDA_TEXTO, SALVAGUARDA_ACAO, SALVAGUARDAS_EXCEPCIONAVEIS, TCLE_FORA_DA_BULA, type Salvaguarda } from "../_shared/politica.ts";

// deno-lint-ignore no-explicit-any
async function estadoSalvaguardas(s: any, pid: string) {
  const { data: av } = await s.from("avaliacoes").select("id, desvios, salvaguardas_bloqueantes, politica_versao, created_at").eq("paciente_id", pid).eq("tipo", "inicial").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const hoje = new Date().toISOString().slice(0, 10);
  const seisMeses = new Date(Date.now() - 183 * 864e5).toISOString().slice(0, 10);
  const [{ count: nLaudos }, { count: nPend }, { data: exc }, { count: nConfTot }] = await Promise.all([
    s.from("arquivos").select("id", { count: "exact", head: true }).eq("paciente_id", pid).eq("tipo", "exame").is("excluido_em", null),
    s.from("exames").select("id", { count: "exact", head: true }).eq("paciente_id", pid).eq("status", "pendente_revisao"),
    s.from("excecoes_clinicas").select("id, tipo, item, justificativa, mitigacao, validade_ate, status, created_at, decidido_em, nota_decisao, autoaprovada, receita_id, solicitante:solicitado_por(nome), decisor:decidido_por(nome)").eq("paciente_id", pid).order("created_at", { ascending: false }).limit(20),
    s.from("exames").select("id", { count: "exact", head: true }).eq("paciente_id", pid).eq("status", "confirmado"),
  ]);
  const excecoes = exc ?? [];
  const excAprovadas = excecoes.filter((x: { status: string; validade_ate: string }) => x.status === "aprovada" && x.validade_ate >= hoje);
  if (!av) return { avaliacao: null, desvios: [], registros: [], pendentes: [] as Salvaguarda[], excecoes, acoes: SALVAGUARDA_ACAO, excepcionaveis: SALVAGUARDAS_EXCEPCIONAVEIS, exames: { laudos: nLaudos ?? 0, pendentes: nPend ?? 0, confirmados: nConfTot ?? 0, recentes: 0 } };
  const [{ data: reg }, { count: nEx }, { data: tcle }, { count: nVideo }] = await Promise.all([
    s.from("salvaguardas_registro").select("salvaguarda, observacao, cumprida_em, profissional_id").eq("avaliacao_id", av.id),
    // só exame CONFERIDO e RECENTE (coleta nos últimos 6 meses) libera a receita: laudo antigo, anexado ou não conferido não basta
    s.from("exames").select("id", { count: "exact", head: true }).eq("paciente_id", pid).eq("status", "confirmado")
      .or(`data_coleta.gte.${seisMeses},and(data_coleta.is.null,created_at.gte.${seisMeses})`),
    s.from("consentimentos").select("aceito, created_at").eq("paciente_id", pid).eq("tipo", "uso_fora_da_bula").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    s.from("atendimentos").select("id", { count: "exact", head: true }).eq("paciente_id", pid).eq("modalidade", "video").not("assinado_em", "is", null),
  ]);
  const pendentes = pendenciasReceita({
    bloqueantes: (av.salvaguardas_bloqueantes ?? []) as Salvaguarda[], cumpridas: (reg ?? []).map((r: { salvaguarda: Salvaguarda }) => r.salvaguarda),
    tcle_fora_da_bula_aceito: !!tcle?.aceito, tem_exames: (nEx ?? 0) > 0, teve_video: (nVideo ?? 0) > 0,
    excecoes: excAprovadas.filter((x: { tipo: string }) => x.tipo === "salvaguarda").map((x: { item: string }) => x.item as Salvaguarda),
  });
  return { avaliacao: av, desvios: av.desvios ?? [], registros: reg ?? [], pendentes, tcle: tcle ?? null, excecoes, acoes: SALVAGUARDA_ACAO, excepcionaveis: SALVAGUARDAS_EXCEPCIONAVEIS,
    exames: { laudos: nLaudos ?? 0, pendentes: nPend ?? 0, confirmados: nConfTot ?? 0, recentes: nEx ?? 0 } };
}

const TIPOS = ["exame", "foto_progresso", "foto_balanca", "documento"];
const MIMES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };


/** Sem valores de laudo para conferir, a tarefa "Exame recebido" deixa de fazer sentido: conclui. */
// deno-lint-ignore no-explicit-any
async function fecharTarefaExame(s: any, pacienteId: string, profId: string) {
  const { count } = await s.from("exames").select("id", { count: "exact", head: true }).eq("paciente_id", pacienteId).eq("status", "pendente_revisao");
  if ((count ?? 0) > 0) return;
  await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString(), resolucao: { motivo: "valores do laudo conferidos", profissional_id: profId } })
    .eq("paciente_id", pacienteId).in("status", ["aberta", "em_andamento"]).like("descricao", "Exame recebido%");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const b = await req.json().catch(() => ({}));
  const ex = await exigir(req, "prontuario", String(b.acao ?? ""));
  if ("erro" in ex) return json({ erro: ex.erro }, ex.status);
  const prof = ex.ses.prof;
  const s = db();
  const audit = (acao: string, registro_id: string | null, dados: unknown) => s.from("auditoria").insert({ ator: null, acao, tabela: "prontuario", registro_id, dados: { ...dados as object, profissional: prof.id } });
  try {
    if (b.acao === "ficha") {
      const pid = b.paciente_id;
      const [h, e, a, at, ia, cons, interp] = await Promise.all([
        s.from("historico").select("*").eq("paciente_id", pid).order("tipo").order("created_at"),
        s.from("exames").select("*").eq("paciente_id", pid).order("data_coleta", { ascending: false, nullsFirst: true }).order("created_at", { ascending: false }),
        s.from("arquivos").select("*").eq("paciente_id", pid).is("excluido_em", null).order("created_at", { ascending: false }),
        s.from("atendimentos").select("id, modalidade, dominio, queixa, anamnese, exame_fisico, dados_informados, hipoteses, cid10, conduta, orientacoes, proximo_retorno, inicio, fim, agendamento_id, assinado_em, assinatura, pdf_sha256, created_at, profissionais(nome)").eq("paciente_id", pid).order("created_at", { ascending: false }),
        // Apoio de IA registrado no prontuário (Res. CFM 2.454/2026): o que a IA propôs, quem validou e o que foi enviado
        s.from("ia_saidas").select("id, agente, versao_agente, categoria, modelo, entrada, proposta, final, status, motivo_recusa, validado_em, enviado_em, created_at, profissionais:validado_por(nome)").eq("paciente_id", pid).order("created_at", { ascending: false }).limit(200),
        s.from("consentimentos").select("tipo, aceito, versao_termo, created_at").eq("paciente_id", pid).eq("tipo", "uso_ia").order("created_at", { ascending: false }).limit(1),
        s.from("exames_interpretacoes").select("id, proposta, status, nota_medico, modelo, created_at, validado_em, exames_ids, validador:validado_por(nome)").eq("paciente_id", pid).order("created_at", { ascending: false }).limit(3),
      ]);
      // Sem link assinado na listagem: cada arquivo é aberto sob demanda por "arquivo_conteudo" (autenticado e auditado)
      const arquivos = (a.data ?? []).map((x) => ({ ...x, url: null }));
      await audit("PRONTUARIO_ACESSO", pid, { arquivos: arquivos.length });   // acesso a dado sensível fica registrado
      return json({ historico: h.data, exames: e.data, arquivos, atendimentos: at.data, apoio_ia: ia.data ?? [], consentimento_ia: cons.data?.[0] ?? null, interpretacoes: interp.data ?? [], ia_ativa_interp: LLM_ATIVO, catalogo: Object.fromEntries(Object.entries(EXAMES_REF).map(([k, v]) => [k, { nome: v.nome, unidade: v.unidade, min: v.min, max: v.max }])), ia_ativa: LLM_ATIVO });
    }
    if (b.acao === "arquivo_conteudo") {
      const { data: arq } = await s.from("arquivos").select("id, paciente_id, caminho, mime, tipo").eq("id", b.id).is("excluido_em", null).maybeSingle();
      if (!arq) return json({ erro: "arquivo não encontrado" }, 404);
      const { data: blob, error } = await s.storage.from(BUCKET).download(arq.caminho);
      if (error || !blob) return json({ erro: "não foi possível abrir o arquivo" }, 500);
      await audit("ARQUIVO_ABERTO", arq.paciente_id, { arquivo: arq.id, tipo: arq.tipo });
      return binario(await blob.arrayBuffer(), arq.mime);
    }
    if (b.acao === "cid_buscar") return json({ itens: buscarCid(String(b.q ?? ""), 20), fonte: FONTE_CID });
    if (b.acao === "historico_salvar") {
      // CID-10 validado na base oficial (DATASUS 2008) e gravado no formato oficial; sem descrição, usa a da CID
      let codigo: string | null = null;
      if (b.codigo && String(b.codigo).trim()) {
        codigo = normalizarCid(String(b.codigo));
        if (!codigo) return json({ erro: `CID-10 "${b.codigo}" não existe na tabela oficial. Busque pelo nome da condição.` }, 400);
      }
      if (!b.descricao && codigo) b.descricao = acharCid(codigo)!.descricao;
      if (!b.descricao || !b.tipo) return json({ erro: "tipo e descrição são obrigatórios" }, 400);
      const reg = { paciente_id: b.paciente_id, tipo: b.tipo, descricao: b.descricao, codigo, status: b.status ?? "ativo", fonte: "medico", registrado_por: prof.id, atualizado_em: new Date().toISOString() };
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
      const n = (x: unknown) => (x == null || x === "" || Number.isNaN(Number(x)) ? null : Number(x));
      const av = classificarExame(b.codigo || null, valor, n(b.ref_min), n(b.ref_max), b.sinal_laudo ?? null);
      const reg = { paciente_id: b.paciente_id, exame: b.exame || (b.codigo ? EXAMES_REF[b.codigo]?.nome : null), codigo: b.codigo || null, valor, unidade: b.unidade || (b.codigo ? EXAMES_REF[b.codigo]?.unidade : null),
        referencia: b.referencia ?? null, ref_min: n(b.ref_min), ref_max: n(b.ref_max), data_coleta: b.data_coleta || null, status: b.status ?? "confirmado", fora_faixa: av.fora_faixa, alerta: av.alerta, nivel: av.nivel, revisado_por: prof.id, revisado_em: new Date().toISOString() };
      if (!reg.exame) return json({ erro: "informe o exame" }, 400);
      const r = b.id ? await s.from("exames").update(reg).eq("id", b.id).select().single() : await s.from("exames").insert({ ...reg, origem: "manual" }).select().single();
      if (r.error) return json({ erro: r.error.message }, 400);
      if (av.alerta && reg.status === "confirmado") await s.from("tarefas").insert({ paciente_id: b.paciente_id, tipo: "retorno", prioridade: av.nivel === "critico" ? "urgente" : "alta", sla_ate: new Date(Date.now() + 12 * 3600e3).toISOString(), descricao: `Exame com alerta: ${reg.exame} = ${valor} ${reg.unidade ?? ""} — ${av.alerta}` });
      await audit("EXAME_SALVO", b.paciente_id, { id: r.data.id, status: reg.status });
      if (reg.status !== "pendente_revisao") await fecharTarefaExame(s, b.paciente_id, prof.id);
      return json({ ok: true, exame: r.data });
    }
    if (b.acao === "exames_confirmar_lote") {
      // Confirma de uma vez os valores extraídos que a equipe conferiu (ids explícitos; nunca "todos" implícito)
      const ids: string[] = Array.isArray(b.ids) ? b.ids.slice(0, 200) : [];
      if (!ids.length) return json({ erro: "nenhum exame selecionado" }, 400);
      const { data: ls } = await s.from("exames").select("id, exame, valor, unidade, alerta, nivel").in("id", ids).eq("paciente_id", b.paciente_id).eq("status", "pendente_revisao");
      await s.from("exames").update({ status: "confirmado", revisado_por: prof.id, revisado_em: new Date().toISOString() }).in("id", (ls ?? []).map((x) => x.id));
      const graves = (ls ?? []).filter((x) => x.nivel === "critico" || x.alerta);
      for (const x of graves) await s.from("tarefas").insert({ paciente_id: b.paciente_id, tipo: "retorno", prioridade: x.nivel === "critico" ? "urgente" : "alta", sla_ate: new Date(Date.now() + 12 * 3600e3).toISOString(), descricao: `Exame com alerta: ${x.exame} = ${x.valor} ${x.unidade ?? ""}${x.alerta ? " — " + x.alerta : ""}` });
      await audit("EXAMES_CONFIRMADOS_LOTE", b.paciente_id, { n: ls?.length ?? 0 });
      await fecharTarefaExame(s, b.paciente_id, prof.id);
      return json({ ok: true, confirmados: ls?.length ?? 0 });
    }
    if (b.acao === "exames_interpretar") {
      if (!LLM_ATIVO) return json({ erro: "IA desligada" }, 400);
      const pid = b.paciente_id;
      const [{ data: ex }, { data: pac }, { data: hist }, { data: rx }, { data: av }, { data: pesos }, { data: cons }] = await Promise.all([
        s.from("exames").select("id, exame, codigo, valor, valor_texto, unidade, referencia, data_coleta, nivel, alerta, created_at").eq("paciente_id", pid).eq("status", "confirmado").order("data_coleta", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).limit(300),
        s.from("pacientes").select("sexo, data_nascimento, etapa").eq("id", pid).single(),
        s.from("historico").select("tipo, descricao").eq("paciente_id", pid).eq("status", "ativo"),
        s.from("receitas").select("farmaco, esquema, status").eq("paciente_id", pid).neq("status", "cancelada").order("created_at", { ascending: false }).limit(1).maybeSingle(),
        s.from("avaliacoes").select("imc").eq("paciente_id", pid).order("created_at", { ascending: false }).limit(1).maybeSingle(),
        s.from("medidas").select("valor, medido_em").eq("paciente_id", pid).eq("tipo", "peso").order("medido_em", { ascending: true }).limit(500),
        s.from("consentimentos").select("aceito").eq("paciente_id", pid).eq("tipo", "uso_ia").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (cons && cons.aceito === false) return json({ erro: "o paciente recusou o uso de IA no cuidado" }, 403);
      if (!ex?.length) return json({ erro: "nenhum exame conferido para interpretar" }, 400);
      // mais recente de cada exame + o valor anterior (tendência); só dados clínicos, sem nome nem documentos
      const porExame = new Map<string, typeof ex>();
      for (const x of ex) { const k = x.codigo || x.exame.toLowerCase(); const l = porExame.get(k) ?? []; if (l.length < 2) l.push(x); porExame.set(k, l); }
      const atuais = [...porExame.values()].map(([a, ant]) => ({ exame: a.exame, valor: a.valor ?? a.valor_texto, unidade: a.unidade, referencia: a.referencia, data: a.data_coleta, nivel: a.nivel, alerta: a.alerta, anterior: ant ? { valor: ant.valor ?? ant.valor_texto, data: ant.data_coleta } : null, id: a.id }));
      const idade = pac?.data_nascimento ? Math.floor((Date.now() - new Date(pac.data_nascimento).getTime()) / 31557600000) : null;
      const contexto = {
        idade, sexo: pac?.sexo ?? null, etapa: pac?.etapa ?? null, imc_inicial: av?.imc ?? null,
        peso: pesos?.length ? { primeiro: Number(pesos[0].valor), atual: Number(pesos.at(-1)!.valor), desde: String(pesos[0].medido_em).slice(0, 10) } : null,
        medicamento_obesidade: rx ? { farmaco: rx.farmaco, status: rx.status, dose_atual_mg: (rx.esquema as Record<string, unknown>)?.dose_atual_mg ?? (rx.esquema as Record<string, unknown>)?.dose_inicial_mg ?? null } : null,
        problemas: (hist ?? []).filter((x) => x.tipo === "problema").map((x) => x.descricao), medicamentos: (hist ?? []).filter((x) => x.tipo === "medicamento").map((x) => x.descricao),
        alergias: (hist ?? []).filter((x) => x.tipo === "alergia").map((x) => x.descricao),
      };
      const entrada = JSON.stringify({ contexto, exames: atuais.map(({ id: _i, ...r }) => r) });
      const { dados, bruto } = await gerarJSON<Record<string, unknown>>(SISTEMA_INTERPRETACAO, entrada, 4000, MODELO_CLINICO);
      await s.from("interacoes_ia").insert({ finalidade: "interpretar_exames", modelo: MODELO_CLINICO, entrada: entrada.slice(0, 20000), saida: dados ?? { erro: "json inválido", bruto: String(bruto ?? "").slice(0, 2000) } });
      if (!dados) return json({ erro: "a IA não devolveu uma análise válida; tente de novo" }, 502);
      const r = await s.from("exames_interpretacoes").insert({ paciente_id: pid, modelo: MODELO_CLINICO, exames_ids: atuais.map((x) => x.id), contexto, proposta: dados, solicitado_por: prof.id }).select().single();
      if (r.error) return json({ erro: r.error.message }, 400);
      await audit("EXAMES_INTERPRETADOS_IA", pid, { id: r.data.id, exames: atuais.length });
      return json({ ok: true, interpretacao: r.data });
    }
    if (b.acao === "exames_interpretacao_validar") {
      if (!eMedico(prof)) return json({ erro: "só médico ou diretor técnico valida a interpretação" }, 403);
      if (!["validada", "recusada"].includes(b.status)) return json({ erro: "status inválido" }, 400);
      if (b.status === "recusada" && String(b.nota ?? "").trim().length < 5) return json({ erro: "diga por que recusou (vai para o registro)" }, 400);
      const { data: it } = await s.from("exames_interpretacoes").update({ status: b.status, nota_medico: String(b.nota ?? "").trim() || null, validado_por: prof.id, validado_em: new Date().toISOString() }).eq("id", b.id).eq("status", "pendente").select("paciente_id").maybeSingle();
      if (!it) return json({ erro: "interpretação não encontrada ou já validada" }, 404);
      await audit("EXAMES_INTERPRETACAO_" + (b.status === "validada" ? "VALIDADA" : "RECUSADA"), it.paciente_id, { id: b.id });
      return json({ ok: true });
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
    if (b.acao === "prescricao") {
      const pid = b.paciente_id;
      const [{ data: p }, { data: rx }, { data: par }] = await Promise.all([
        s.from("pacientes").select("*").eq("id", pid).single(),
        s.from("receitas").select("*").eq("paciente_id", pid).order("created_at", { ascending: false }).limit(10),
        s.from("pareceres").select("conduta_final, dose_final_mg, entrada, decidido_em").eq("paciente_id", pid).not("decidido_em", "is", null).order("decidido_em", { ascending: false }).limit(1).maybeSingle(),
      ]);
      const rasc = (rx ?? []).find((r) => r.status === "rascunho");
      const farmaco = par?.conduta_final === "trocar_molecula" ? "tirzepatida" : (rasc?.farmaco ?? par?.entrada?.farmaco ?? null);
      const dose = par?.dose_final_mg != null ? Number(par.dose_final_mg) : rasc?.dose_mg ?? rasc?.esquema?.dose_mg ?? (farmaco ? { semaglutida_2_4: 0.25, tirzepatida: 2.5, liraglutida_3: 0.6 }[farmaco as string] : null);
      const sug = farmaco && dose != null ? apresentacaoPara(farmaco, Number(dose)) : null;
      return json({ paciente: p, faltantes: faltantes(p ?? {}), receitas: rx, sugestao: sug ? { apresentacao_id: sug.id, dose_mg: Number(dose), semanas: 4, origem: par?.decidido_em ? "parecer decidido" : rasc ? "receita em rascunho (decisão médica)" : "início de titulação" } : null,
        apresentacoes: APRESENTACOES, politica: POLITICA_PADRAO, salvaguardas_pendentes: (await estadoSalvaguardas(s, pid)).pendentes, faixa_flexibilizada: !!p?.faixa_flexibilizada });
    }
    if (b.acao === "dados_salvar") {
      const upd: Record<string, unknown> = {};
      if (b.cpf !== undefined) { const c = validarCPF(b.cpf); if (!c) return json({ erro: "CPF inválido" }, 400); upd.cpf = c; }
      if (b.data_nascimento !== undefined) { const d = normalizarNascimento(b.data_nascimento); if (!d) return json({ erro: "Data de nascimento inválida (dd/mm/aaaa, 18 anos ou mais)" }, 400); upd.data_nascimento = d; }
      if (b.cep !== undefined) { const c = normalizarCEP(b.cep); if (!c) return json({ erro: "CEP inválido" }, 400); upd.cep = c; }
      for (const k of ["nome", "sexo", "email", "logradouro", "numero", "complemento", "bairro", "cidade", "uf", "nome_mae", "tabagismo"]) if (b[k] !== undefined) upd[k] = b[k] === "" ? null : b[k];
      if (upd.uf) upd.uf = String(upd.uf).toUpperCase().slice(0, 2);
      const { data, error } = await s.from("pacientes").update(upd).eq("id", b.paciente_id).select().single();
      if (error) return json({ erro: error.message }, 400);
      await audit("DADOS_RECEITA_EDITADOS", b.paciente_id, { campos: Object.keys(upd) });
      return json({ ok: true, paciente: data, faltantes: faltantes(data) });
    }
    if (b.acao === "cep") return json({ endereco: await buscarCEP(b.cep) });
    if (b.acao === "pedir_dados") {
      const { data: p } = await s.from("pacientes").select("id, wa_id, etapa").eq("id", b.paciente_id).single();
      // Sem indicação de medicação, pedir dados "para emitir sua receita" confunde o paciente: só com confirmação explícita
      if (["nao_elegivel", "bloqueado"].includes(String(p?.etapa)) && !b.confirmar_sem_indicacao)
        return json({ erro: `Este paciente está como ${p!.etapa === "bloqueado" ? "bloqueado" : "não elegível"} para medicação. O pedido diz "para emitir sua receita". Envie só se houver uma receita de fato.`, exige_confirmacao: true }, 409);
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", p!.id).single();
      const texto = "Para emitir sua receita, preciso de alguns dados: CPF, data de nascimento e endereço. Leva 1 minuto.";
      if (await duplicadoRecente(s, conv!.id, texto)) return json({ ok: true, duplicado: true });
      wa.caixaSaida.length = 0;
      const r = wa.dentroJanela24h(conv?.ultima_entrada_em) ? await wa.botoes(p!.wa_id, texto, [{ id: "dados:iniciar", titulo: "Enviar meus dados" }]) : await wa.template(p!.wa_id, "dados_receita");
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto, payload: r.body ?? null, tipo: String(r.body?.type ?? "text") });
      return json({ ok: true, via: wa.dentroJanela24h(conv?.ultima_entrada_em) ? "mensagem" : "template", erro: r.erro });
    }
    if (b.acao === "pedir_exames") {
      const { data: p } = await s.from("pacientes").select("id, wa_id, nome").eq("id", b.paciente_id).single();
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", p!.id).single();
      if (!wa.dentroJanela24h(conv?.ultima_entrada_em)) return json({ erro: "Fora da janela de 24 h do WhatsApp: o pedido só pode ir quando o paciente mandar uma mensagem (ou por modelo aprovado na Meta)." }, 400);
      const nome = String(p?.nome ?? "").split(" ")[0];
      const texto = `${nome ? nome + ", p" : "P"}ara o médico liberar a sua receita com segurança, precisamos dos seus exames de sangue recentes:\n• glicemia ou hemoglobina glicada\n• creatinina (rim)\n• TGO e TGP (fígado)\n• colesterol, frações e triglicerídeos\n\nSe já tem, mande foto ou PDF por aqui. Se ainda não fez, toque em *Preciso do pedido* que a equipe envia.`;
      if (await duplicadoRecente(s, conv!.id, texto)) return json({ ok: true, duplicado: true });
      wa.caixaSaida.length = 0;
      const r = await wa.botoes(p!.wa_id, texto, [{ id: "m:arquivos_exame", titulo: "Enviar exames" }, { id: "exames:pedido", titulo: "Preciso do pedido" }]);
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto, payload: r.body ?? null, tipo: "interactive" });
      await audit("EXAMES_PEDIDOS_PACIENTE", p!.id, {});
      return json({ ok: true, erro: r.erro });
    }
    if (b.acao === "excecao_solicitar") {
      const tipo = String(b.tipo ?? ""), item = String(b.item ?? "").trim(), just = String(b.justificativa ?? "").trim();
      if (!["salvaguarda", "teto_dose", "fora_diretriz"].includes(tipo)) return json({ erro: "tipo de exceção inválido" }, 400);
      if (tipo === "salvaguarda" && !SALVAGUARDAS_EXCEPCIONAVEIS.includes(item as Salvaguarda)) return json({ erro: "Esta salvaguarda não admite exceção (consentimento e justificativa médica são obrigatórios)." }, 400);
      if (tipo === "fora_diretriz" && item.length < 10) return json({ erro: "Descreva o que está fora da diretriz (mín. 10 caracteres)." }, 400);
      if (just.length < 60) return json({ erro: "Justificativa clínica: mínimo de 60 caracteres (benefício esperado, por que não seguir o padrão, riscos)." }, 400);
      const dias = Math.min(90, Math.max(1, Number(b.validade_dias) || 30));
      const { data: av } = await s.from("avaliacoes").select("id").eq("paciente_id", b.paciente_id).eq("tipo", "inicial").order("created_at", { ascending: false }).limit(1).maybeSingle();
      const reg = { paciente_id: b.paciente_id, avaliacao_id: av?.id ?? null, tipo, item: tipo === "teto_dose" ? "teto_dose" : item.slice(0, 300), justificativa: just.slice(0, 3000), mitigacao: String(b.mitigacao ?? "").trim().slice(0, 1000) || null,
        validade_ate: new Date(Date.now() + dias * 864e5).toISOString().slice(0, 10), solicitado_por: prof.id };
      const r = await s.from("excecoes_clinicas").insert(reg).select().single();
      if (r.error) return json({ erro: r.error.message }, 400);
      const rot = tipo === "salvaguarda" ? SALVAGUARDA_TEXTO[item as Salvaguarda] : tipo === "teto_dose" ? "dose acima do teto da faixa" : item;
      await s.from("tarefas").insert({ paciente_id: b.paciente_id, tipo: "excecao_clinica", dominio: "medico", prioridade: "alta", sla_ate: new Date(Date.now() + 24 * 3600e3).toISOString(),
        descricao: `Exceção clínica para aprovar: ${rot}. Pedida por ${prof.nome}.`, resolucao: { excecao_id: r.data.id } });
      await audit("EXCECAO_SOLICITADA", b.paciente_id, { id: r.data.id, tipo, item: reg.item });
      return json({ ok: true, excecao: r.data });
    }
    if (b.acao === "excecao_decidir") {
      const { data: aprovador } = await s.from("profissionais").select("papel, aprova_excecoes").eq("id", prof.id).single();
      const lider = aprovador?.papel === "diretor_tecnico" || !!aprovador?.aprova_excecoes;
      if (!lider) return json({ erro: "Só o líder clínico (diretor técnico ou médico autorizado a aprovar exceções) decide." }, 403);
      if (!["aprovada", "negada"].includes(b.decisao)) return json({ erro: "decisão inválida" }, 400);
      const { data: ex } = await s.from("excecoes_clinicas").select("id, paciente_id, solicitado_por, status").eq("id", b.id).single();
      if (!ex || ex.status !== "pendente") return json({ erro: "exceção não encontrada ou já decidida" }, 404);
      const auto = ex.solicitado_por === prof.id;
      if (auto && aprovador?.papel !== "diretor_tecnico") return json({ erro: "Quem pediu a exceção não pode aprovar a própria solicitação." }, 403);
      if (String(b.nota ?? "").trim().length < (b.decisao === "negada" || auto ? 20 : 0)) return json({ erro: auto ? "Autoaprovação do diretor técnico exige nota (mín. 20 caracteres)." : "Diga por que negou (mín. 20 caracteres)." }, 400);
      await s.from("excecoes_clinicas").update({ status: b.decisao, decidido_por: prof.id, decidido_em: new Date().toISOString(), nota_decisao: String(b.nota ?? "").trim() || null, autoaprovada: auto }).eq("id", ex.id);
      await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString() }).eq("tipo", "excecao_clinica").eq("paciente_id", ex.paciente_id).contains("resolucao", { excecao_id: ex.id }).in("status", ["aberta", "em_andamento"]);
      await audit(b.decisao === "aprovada" ? (auto ? "EXCECAO_AUTOAPROVADA" : "EXCECAO_APROVADA") : "EXCECAO_NEGADA", ex.paciente_id, { id: ex.id });
      return json({ ok: true });
    }
    if (b.acao === "excecao_cancelar") {
      const { data: ex } = await s.from("excecoes_clinicas").update({ status: "cancelada" }).eq("id", b.id).eq("status", "pendente").eq("solicitado_por", prof.id).select("paciente_id").maybeSingle();
      if (!ex) return json({ erro: "só quem pediu cancela, e só enquanto pendente" }, 400);
      await audit("EXCECAO_CANCELADA", ex.paciente_id, { id: b.id });
      return json({ ok: true });
    }
    if (b.acao === "excecoes_log") {
      let q = s.from("excecoes_clinicas").select("id, paciente_id, tipo, item, justificativa, mitigacao, validade_ate, status, created_at, decidido_em, nota_decisao, autoaprovada, receita_id, pacientes(nome), solicitante:solicitado_por(nome), decisor:decidido_por(nome), receitas(apresentacao, dose_mg, assinada_em)").order("created_at", { ascending: false }).limit(500);
      if (b.status) q = q.eq("status", b.status);
      const { data, error } = await q;
      if (error) return json({ erro: error.message }, 400);
      return json({ excecoes: data ?? [], textos: SALVAGUARDA_TEXTO });
    }
    if (b.acao === "item") {
      const it = montarItem(b.apresentacao_id, Number(b.dose_mg), Number(b.semanas ?? 4));
      const { data: p } = b.paciente_id ? await s.from("pacientes").select("*").eq("id", b.paciente_id).single() : { data: null };
      return json({ item: it, pacote: p ? { memed: pacote(p, it, "memed"), mevo: pacote(p, it, "mevo"), cfm: pacote(p, it, "cfm") } : null, faltantes: p ? faltantes(p) : [] });
    }
    if (b.acao === "desvios") {
      const e = await estadoSalvaguardas(s, b.paciente_id);
      return json({ ...e, textos: SALVAGUARDA_TEXTO });
    }
    if (b.acao === "salvaguarda_marcar") {
      const sg = b.salvaguarda as Salvaguarda;
      if (!SALVAGUARDA_TEXTO[sg]) return json({ erro: "salvaguarda desconhecida" }, 400);
      if (["tcle_fora_da_bula", "exames_antes_da_receita", "video_primeira_consulta"].includes(sg)) return json({ erro: "Essa salvaguarda é verificada nos dados (aceite do paciente, exame lançado ou vídeo assinado), não marcada à mão." }, 400);
      if (sg === "justificativa_medica" && String(b.observacao ?? "").trim().length < 40) return json({ erro: "Escreva a justificativa clínica (mín. 40 caracteres)." }, 400);
      const { data: av } = await s.from("avaliacoes").select("paciente_id").eq("id", b.avaliacao_id).single();
      const { error } = await s.from("salvaguardas_registro").upsert({ avaliacao_id: b.avaliacao_id, paciente_id: av!.paciente_id, salvaguarda: sg, observacao: b.observacao ?? null, profissional_id: prof.id, cumprida_em: new Date().toISOString() }, { onConflict: "avaliacao_id,salvaguarda" });
      if (error) return json({ erro: error.message }, 400);
      await audit("SALVAGUARDA_CUMPRIDA", av!.paciente_id, { salvaguarda: sg, avaliacao_id: b.avaliacao_id });
      return json({ ok: true, ...(await estadoSalvaguardas(s, av!.paciente_id)) });
    }
    if (b.acao === "tcle_enviar") {
      const { data: p } = await s.from("pacientes").select("id, wa_id, nome, faixa_flexibilizada").eq("id", b.paciente_id).single();
      if (!p?.faixa_flexibilizada) return json({ erro: "Paciente fora da faixa flexibilizada: TCLE de uso fora da bula não se aplica." }, 400);
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", p.id).single();
      if (!wa.dentroJanela24h(conv?.ultima_entrada_em)) return json({ erro: "Fora da janela de 24 h do WhatsApp: peça ao paciente que mande uma mensagem ou envie na teleconsulta." }, 400);
      const texto = TCLE_FORA_DA_BULA.texto(String(p.nome ?? "").split(" ")[0]);
      if (await duplicadoRecente(s, conv!.id, texto)) return json({ ok: true, duplicado: true });
      wa.caixaSaida.length = 0;
      const r = await wa.botoes(p.wa_id, texto, [{ id: `tcle:aceito:${TCLE_FORA_DA_BULA.versao}`, titulo: "Li e aceito" }, { id: "tcle:duvida", titulo: "Tenho dúvidas" }]);
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto, payload: r.body ?? null, tipo: "interactive" });
      await audit("TCLE_FORA_DA_BULA_ENVIADO", p.id, { versao: TCLE_FORA_DA_BULA.versao });
      return json({ ok: true, erro: r.erro });
    }
    if (b.acao === "receita_registrar") {
      const it = montarItem(b.apresentacao_id, Number(b.dose_mg), Number(b.semanas ?? 4));
      if (it.bloqueios.length) return json({ erro: "Combinação bloqueada: " + it.bloqueios.join(" ") }, 400);
      // Política Homie: salvaguardas dos desvios do padrão ouro e teto de dose da faixa flexibilizada.
      const { data: pf } = await s.from("pacientes").select("faixa_flexibilizada").eq("id", b.paciente_id).single();
      const est = await estadoSalvaguardas(s, b.paciente_id);
      const hojeR = new Date().toISOString().slice(0, 10);
      const excValidas = (est.excecoes ?? []).filter((x: { status: string; validade_ate: string; receita_id: string | null }) => x.status === "aprovada" && x.validade_ate >= hojeR && !x.receita_id);
      const teto = checarDoseFlex(it.apresentacao.farmaco, it.dose_mg, !!pf?.faixa_flexibilizada);
      if (teto && !excValidas.some((x: { tipo: string }) => x.tipo === "teto_dose")) return json({ erro: teto + " Para prescrever acima, peça exceção ao líder clínico.", pode_excecao: "teto_dose" }, 400);
      if (est.pendentes.length) return json({ erro: "Salvaguardas pendentes antes da receita: " + est.pendentes.map((x) => SALVAGUARDA_TEXTO[x]).join("; ") + ". Veja no quadro 1 (Liberação clínica) como resolver.", pendentes: est.pendentes }, 400);
      if (!b.codigo && !b.link) return json({ erro: "Informe o código ou o link da receita emitida." }, 400);
      if (b.numero_sncr && !validarSNCR(b.numero_sncr)) return json({ erro: "Número SNCR fora do formato (ex.: 2611.7-35.017374001)." }, 400);
      if (it.apresentacao.farmaco === "semaglutida_dm2") return json({ erro: "Apresentação fora da indicação em bula para obesidade." }, 400);
      const reg = { apresentacao: it.apresentacao.descricao, apresentacao_id: it.apresentacao.id, dose_mg: it.dose_mg, semanas: it.semanas, posologia: it.posologia, quantidade: it.quantidade,
        plataforma_externa: b.plataforma, plataforma_externa_id: b.codigo ?? null, codigo_receita: b.codigo ?? null, link_receita: b.link ?? null, numero_sncr: b.numero_sncr || null,
        status: "assinada", assinada_em: new Date().toISOString(), emitida_em: new Date().toISOString(), profissional_id: prof.id, validade_dias: 90,
        excecoes: excValidas.map((x: { id: string }) => x.id) };
      let r;
      if (b.receita_id) r = await s.from("receitas").update(reg).eq("id", b.receita_id).select().single();
      else {
        const { data: at } = await s.from("atendimentos").select("id").eq("paciente_id", b.paciente_id).not("assinado_em", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (!at) return json({ erro: "Não há atendimento médico assinado para este paciente: registre a decisão antes da receita." }, 400);
        r = await s.from("receitas").insert({ ...reg, paciente_id: b.paciente_id, atendimento_id: at.id, farmaco: it.apresentacao.farmaco, esquema: { dose_mg: it.dose_mg, semanas: it.semanas, origem: "console" } }).select().single();
      }
      if (r.error) return json({ erro: r.error.message }, 400);
      if (excValidas.length) await s.from("excecoes_clinicas").update({ receita_id: r.data.id }).in("id", excValidas.map((x: { id: string }) => x.id));
      await s.from("tarefas").update({ status: "concluida", concluida_em: new Date().toISOString(), resolucao: { receita_id: r.data.id } }).eq("paciente_id", b.paciente_id).eq("tipo", "renovacao_receita").in("status", ["aberta", "em_andamento"]);
      await audit("RECEITA_REGISTRADA", b.paciente_id, { receita_id: r.data.id, plataforma: b.plataforma, sncr: b.numero_sncr ?? null });
      return json({ ok: true, receita: r.data });
    }
    if (b.acao === "receita_enviar") {
      const { data: rx } = await s.from("receitas").select("*, pacientes(wa_id, nome)").eq("id", b.receita_id).single();
      if (!rx?.link_receita && !rx?.codigo_receita) return json({ erro: "Receita sem link ou código." }, 400);
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", rx.paciente_id).single();
      const nome = String(rx.pacientes?.nome ?? "").split(" ")[0];
      const texto = `${nome ? nome + ", s" : "S"}ua receita digital está pronta e assinada ✓\n\n${rx.apresentacao}\n${rx.posologia}\n\n${rx.link_receita ? "Acesse: " + rx.link_receita + "\n" : ""}${rx.codigo_receita ? "Código da receita: " + rx.codigo_receita + "\n" : ""}\nA receita vale 90 dias, fica retida na farmácia e pode ser usada na farmácia de sua escolha.`;
      if (await duplicadoRecente(s, conv!.id, texto, 120)) return json({ ok: true, duplicado: true });
      wa.caixaSaida.length = 0;
      const dentro = wa.dentroJanela24h(conv?.ultima_entrada_em);
      const r = dentro ? await wa.texto(rx.pacientes.wa_id, texto) : await wa.template(rx.pacientes.wa_id, "receita_pronta");
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: dentro ? texto : "[template receita_pronta]", payload: r.body ?? null, tipo: dentro ? "text" : "template" });
      await s.from("receitas").update({ enviada_paciente_em: new Date().toISOString() }).eq("id", rx.id);
      return json({ ok: true, via: dentro ? "mensagem" : "template", erro: r.erro });
    }
    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    console.error(e);
    return json({ erro: String((e as Error)?.message ?? e) }, 500);
  }
});
