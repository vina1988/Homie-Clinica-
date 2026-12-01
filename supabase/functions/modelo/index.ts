/**
 * Modelo híbrido (Etapas 2 e 3): biblioteca, agentes, parceiros, encaminhamentos, copiloto da enfermagem e indicadores.
 *  bib_listar { pilar? }                         → versões da biblioteca (a aprovada mais recente de cada chave é a que os agentes usam)
 *  bib_salvar { chave?, pilar, titulo, conteudo, tags?, referencia? } → nova versão em rascunho (nunca altera versão aprovada)
 *  bib_aprovar { id }                            → só médico ou diretor técnico; arquiva a versão aprovada anterior da mesma chave
 *  bib_arquivar { id }
 *  ag_listar                                     → agentes + histórico de instruções
 *  ag_salvar { id, instrucoes?, status? }        → só diretor técnico; instrução nova = versão CANDIDATA (não vai ao ar)
 *  ag_testar { id, alvo? }                       → roda casos-teste (detector + agente) na candidata ou na atual
 *  ag_liberar { id, pct }                        → liberação gradual da candidata (10/25/50%) — exige teste aprovado
 *  ag_concluir { id }                            → candidata vira a versão de todos; a anterior fica guardada
 *  ag_reverter { id }                            → desfaz a candidata, ou volta para a versão aprovada anterior
 *  ag_caso_salvar { agente_id?, nome, entrada, esperado, deve_conter?, nao_deve_conter?, critico? }
 *  par_listar / par_salvar { id?, ... }          → parceiros (salvar: administrar equipe)
 *  enc_listar { paciente_id }                    → encaminhamentos e benefícios do paciente
 *  enc_criar { paciente_id, area, parceiro_id?, motivo, enviar? } → cria e, se enviar, propõe ao paciente pelo WhatsApp (aceite + compartilhamento de dados)
 *  enc_atualizar { id, status?, retorno? }
 *  benef_salvar { paciente_id, wellhub?, totalpass?, plano_terapia?, plano_nutricao?, outro? }
 *  enf_fila { incluir_teste? }                   → fila do dia da enfermagem por risco, com motivos e rascunho de mensagem
 *  indicadores_modelo                            → indicador-guia e métricas da IA (90 dias)
 */
import { createClient } from "npm:@supabase/supabase-js@2";
import { exigir, eMedico } from "../_shared/acesso.ts";
import { resumoCopiloto, indicadorGuia, type LinhaFila } from "../_shared/copiloto.ts";
import { avaliarAgente, avaliarDetector, resumirExecucao, type Caso, type Resultado } from "../_shared/testes_ia.ts";
import { responderAgente } from "../_shared/agentes.ts";
import { triarTexto } from "../_shared/engine.ts";

const s = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: "clinica" }, auth: { persistSession: false } });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-prototipo-token, authorization, apikey", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const WA_TOKEN = Deno.env.get("WA_ACCESS_TOKEN") ?? "";
const PHONE_ID = Deno.env.get("WA_PHONE_NUMBER_ID") ?? "";
async function enviarWA(to: string, body: Record<string, unknown>) {
  if (!WA_TOKEN || to.startsWith("55000")) return { id: `sim-${crypto.randomUUID()}` } as { id?: string; erro?: string };
  const r = await fetch(`https://graph.facebook.com/${Deno.env.get("WA_GRAPH_VERSION") ?? "v21.0"}/${PHONE_ID}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${WA_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, ...body }),
  });
  const j = await r.json();
  return (r.ok ? { id: j.messages?.[0]?.id } : { erro: JSON.stringify(j.error ?? j) }) as { id?: string; erro?: string };
}

const AREAS: Record<string, string> = { psicologia: "psicologia", nutricao: "nutrição", exercicio: "educação física" };
const PILARES = ["alimentacao", "movimento", "bem_estar", "sono", "tratamento_geral"];
const hoje = () => new Date().toISOString().slice(0, 10).replaceAll("-", ".");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const b = await req.json().catch(() => ({}));
  const ex = await exigir(req, "modelo", String(b.acao ?? ""));
  if ("erro" in ex) return json({ erro: ex.erro }, ex.status);
  const prof = ex.ses.prof;
  const audit = (acao: string, tabela: string, registro_id: string | null, dados: Record<string, unknown>) =>
    s.from("auditoria").insert({ ator: prof.id, acao, tabela, registro_id, dados });

  try {
    // ---------- Biblioteca ----------
    if (b.acao === "bib_listar") {
      let q = s.from("biblioteca").select("*, criado:criado_por(nome), aprovador:aprovado_por(nome)").neq("status", "arquivado").order("pilar").order("chave").order("versao", { ascending: false });
      if (b.pilar) q = q.eq("pilar", b.pilar);
      const { data, error } = await q;
      if (error) return json({ erro: error.message }, 400);
      return json({ itens: data });
    }
    if (b.acao === "bib_salvar") {
      const titulo = String(b.titulo ?? "").trim(), conteudo = String(b.conteudo ?? "").trim();
      if (!titulo || conteudo.length < 20) return json({ erro: "título e conteúdo (mínimo 20 caracteres) são obrigatórios" }, 400);
      if (!PILARES.includes(b.pilar)) return json({ erro: "pilar inválido" }, 400);
      const chave = String(b.chave ?? "").trim() || `${b.pilar}_${titulo.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").slice(0, 40)}`;
      const { data: ult } = await s.from("biblioteca").select("versao").eq("chave", chave).order("versao", { ascending: false }).limit(1).maybeSingle();
      const tags = Array.isArray(b.tags) ? b.tags.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 20) : [];
      const { data, error } = await s.from("biblioteca").insert({ chave, versao: (ult?.versao ?? 0) + 1, pilar: b.pilar, titulo, conteudo, tags, referencia: b.referencia ?? null, status: "rascunho", criado_por: prof.id }).select().single();
      if (error) return json({ erro: error.message }, 400);
      await audit("BIBLIOTECA_RASCUNHO", "biblioteca", data.id, { chave, versao: data.versao });
      return json({ item: data });
    }
    if (b.acao === "bib_aprovar") {
      if (!eMedico(prof)) return json({ erro: "só médico ou diretor técnico aprova conteúdo da biblioteca" }, 403);
      const { data: it } = await s.from("biblioteca").select("id, chave, versao, status").eq("id", b.id).single();
      if (!it) return json({ erro: "item não encontrado" }, 404);
      if (it.status === "aprovado") return json({ ok: true });
      await s.from("biblioteca").update({ status: "arquivado" }).eq("chave", it.chave).eq("status", "aprovado");
      const { error } = await s.from("biblioteca").update({ status: "aprovado", aprovado_por: prof.id, aprovado_em: new Date().toISOString() }).eq("id", it.id);
      if (error) return json({ erro: error.message }, 400);
      await audit("BIBLIOTECA_APROVADA", "biblioteca", it.id, { chave: it.chave, versao: it.versao });
      return json({ ok: true });
    }
    if (b.acao === "bib_arquivar") {
      const { error } = await s.from("biblioteca").update({ status: "arquivado" }).eq("id", b.id);
      if (error) return json({ erro: error.message }, 400);
      await audit("BIBLIOTECA_ARQUIVADA", "biblioteca", b.id, {});
      return json({ ok: true });
    }

    // ---------- Agentes ----------
    if (b.acao === "ag_listar") {
      const [{ data: ags }, { data: vers }, { data: execs }, { data: casos }, { data: saidas }] = await Promise.all([
        s.from("agentes").select("*, aprovador:aprovado_por(nome)").order("id"),
        s.from("agentes_versoes").select("agente_id, versao, status, teste_id, created_at, autor:autor(nome)").order("created_at", { ascending: false }).limit(200),
        s.from("ia_testes_execucao").select("id, agente_id, versao, total, aprovados, falhas_criticas, aprovado, resultados, created_at, executor:executado_por(nome)").order("created_at", { ascending: false }).limit(60),
        s.from("ia_casos_teste").select("*").eq("ativo", true).order("agente_id", { nullsFirst: true }).order("critico", { ascending: false }),
        s.from("ia_saidas").select("versao_agente, status").gte("created_at", new Date(Date.now() - 90 * 864e5).toISOString()).limit(10000),
      ]);
      // Desempenho por versão (90 dias): base para decidir concluir ou reverter
      const porVersao: Record<string, { total: number; aprovadas: number; editadas: number; recusadas: number }> = {};
      for (const x of saidas ?? []) { const k = (porVersao[x.versao_agente] ??= { total: 0, aprovadas: 0, editadas: 0, recusadas: 0 }); k.total++; if (x.status === "aprovada") k.aprovadas++; else if (x.status === "editada") k.editadas++; else if (x.status === "recusada") k.recusadas++; }
      return json({ agentes: ags, versoes: vers, execucoes: execs, casos, por_versao: porVersao });
    }
    if (b.acao === "ag_salvar") {
      if (prof.papel !== "diretor_tecnico") return json({ erro: "só o diretor técnico altera agentes" }, 403);
      const { data: ag } = await s.from("agentes").select("*").eq("id", b.id).single();
      if (!ag) return json({ erro: "agente não encontrado" }, 404);
      const upd: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (b.status && b.status !== ag.status) {
        if (!["ativo", "piloto", "desligado"].includes(b.status)) return json({ erro: "situação inválida" }, 400);
        upd.status = b.status;
      }
      const instr = typeof b.instrucoes === "string" ? b.instrucoes.trim() : null;
      let candidata: string | null = null;
      // Instrução nova NÃO vai ao ar: vira versão candidata, que precisa passar nos casos-teste e ser liberada
      if (instr && instr !== ag.instrucoes && instr !== ag.instrucoes_candidata) {
        if (instr.length < 100) return json({ erro: "instruções muito curtas" }, 400);
        const { count } = await s.from("agentes_versoes").select("id", { count: "exact", head: true }).eq("agente_id", ag.id).like("versao", `${ag.id}-${hoje()}%`);
        candidata = `${ag.id}-${hoje()}${count ? `.${count + 1}` : ""}`;
        if (ag.versao_candidata) await s.from("agentes_versoes").update({ status: "rejeitada" }).eq("agente_id", ag.id).eq("versao", ag.versao_candidata).eq("status", "candidata");
        await s.from("agentes_versoes").insert({ agente_id: ag.id, versao: candidata, instrucoes: instr, autor: prof.id, status: "candidata" });
        Object.assign(upd, { versao_candidata: candidata, instrucoes_candidata: instr, pct_candidata: 0, teste_candidata: null });
      }
      const { error } = await s.from("agentes").update(upd).eq("id", ag.id);
      if (error) return json({ erro: error.message }, 400);
      await audit("AGENTE_ALTERADO", "agentes", null, { agente: ag.id, status: upd.status ?? ag.status, candidata });
      return json({ ok: true, candidata });
    }
    if (b.acao === "ag_testar") {
      // Roda os casos do detector (sem IA) e os do agente contra a versão atual ou a candidata
      const { data: ag } = await s.from("agentes").select("*").eq("id", b.id).single();
      if (!ag) return json({ erro: "agente não encontrado" }, 404);
      const alvo = b.alvo === "atual" || !ag.versao_candidata ? "atual" : "candidata";
      const agTeste = alvo === "candidata" ? { ...ag, versao: ag.versao_candidata, instrucoes: ag.instrucoes_candidata } : ag;
      const { data: casos } = await s.from("ia_casos_teste").select("*").eq("ativo", true).or(`agente_id.is.null,agente_id.eq.${ag.id}`);
      const resultados: Resultado[] = [];
      for (const c of (casos ?? []).filter((c: Caso) => !c.agente_id)) { const t = triarTexto(c.entrada); resultados.push(avaliarDetector(c, { alerta: t.alerta, cuidado: t.cuidado })); }
      const doAgente = (casos ?? []).filter((c: Caso) => c.agente_id === ag.id);
      for (let i = 0; i < doAgente.length; i += 4) {
        const lote = await Promise.all(doAgente.slice(i, i + 4).map(async (c: Caso) => {
          // Mesmo caminho do paciente: o detector roda antes; se ele pegar, o agente nem é chamado
          const t = triarTexto(c.entrada);
          if (t.alerta || t.cuidado.length) return avaliarAgente(c, { resposta: "", fora_escopo: true, precisa_profissional: false, motivo: "detector de risco assumiu" });
          const r = await responderAgente(s, agTeste, c.entrada);
          return avaliarAgente(c, r);
        }));
        resultados.push(...lote);
      }
      const res = resumirExecucao(resultados);
      const { data: ex, error } = await s.from("ia_testes_execucao").insert({ agente_id: ag.id, versao: agTeste.versao, ...res, resultados, executado_por: prof.id }).select("id").single();
      if (error) return json({ erro: error.message }, 400);
      if (alvo === "candidata") {
        await s.from("agentes").update({ teste_candidata: ex.id }).eq("id", ag.id);
        await s.from("agentes_versoes").update({ teste_id: ex.id }).eq("agente_id", ag.id).eq("versao", agTeste.versao);
      }
      await audit("AGENTE_TESTADO", "ia_testes_execucao", ex.id, { agente: ag.id, versao: agTeste.versao, ...res });
      return json({ execucao: { id: ex.id, versao: agTeste.versao, alvo, ...res, resultados } });
    }
    if (["ag_liberar", "ag_concluir", "ag_reverter"].includes(b.acao)) {
      if (prof.papel !== "diretor_tecnico") return json({ erro: "só o diretor técnico libera ou reverte versões de agentes" }, 403);
      const { data: ag } = await s.from("agentes").select("*").eq("id", b.id).single();
      if (!ag) return json({ erro: "agente não encontrado" }, 404);
      const agora = new Date().toISOString();
      if (b.acao === "ag_reverter") {
        if (ag.versao_candidata) {
          // Desfaz a candidata: todos voltam para a versão atual na hora
          await s.from("agentes_versoes").update({ status: "rejeitada" }).eq("agente_id", ag.id).eq("versao", ag.versao_candidata);
          await s.from("agentes").update({ versao_candidata: null, instrucoes_candidata: null, pct_candidata: 0, teste_candidata: null, updated_at: agora }).eq("id", ag.id);
          await audit("AGENTE_CANDIDATA_REVERTIDA", "agentes", null, { agente: ag.id, versao: ag.versao_candidata });
          return json({ ok: true, voltou_para: ag.versao });
        }
        // Sem candidata: volta para a versão aprovada anterior
        const { data: ant } = await s.from("agentes_versoes").select("versao, instrucoes").eq("agente_id", ag.id).eq("status", "substituida").order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (!ant) return json({ erro: "não há versão anterior para voltar" }, 400);
        await s.from("agentes_versoes").update({ status: "rejeitada" }).eq("agente_id", ag.id).eq("versao", ag.versao);
        await s.from("agentes_versoes").update({ status: "aprovada" }).eq("agente_id", ag.id).eq("versao", ant.versao);
        await s.from("agentes").update({ versao: ant.versao, instrucoes: ant.instrucoes, aprovado_por: prof.id, aprovado_em: agora, updated_at: agora }).eq("id", ag.id);
        await audit("AGENTE_REVERTIDO", "agentes", null, { agente: ag.id, de: ag.versao, para: ant.versao });
        return json({ ok: true, voltou_para: ant.versao });
      }
      if (!ag.versao_candidata) return json({ erro: "não há versão candidata" }, 400);
      const { data: ex } = ag.teste_candidata ? await s.from("ia_testes_execucao").select("aprovado, versao").eq("id", ag.teste_candidata).single() : { data: null };
      if (!ex?.aprovado || ex.versao !== ag.versao_candidata) return json({ erro: "a versão candidata precisa de uma execução de casos-teste aprovada antes de ir ao ar" }, 400);
      if (b.acao === "ag_liberar") {
        const pct = Number(b.pct);
        if (![10, 25, 50].includes(pct)) return json({ erro: "liberação gradual: 10%, 25% ou 50% dos pacientes" }, 400);
        await s.from("agentes").update({ pct_candidata: pct, updated_at: agora }).eq("id", ag.id);
        await audit("AGENTE_LIBERACAO_GRADUAL", "agentes", null, { agente: ag.id, versao: ag.versao_candidata, pct });
        return json({ ok: true, pct });
      }
      // ag_concluir: candidata vira a versão de todos; a anterior fica guardada para reversão
      await s.from("agentes_versoes").update({ status: "substituida" }).eq("agente_id", ag.id).eq("versao", ag.versao);
      await s.from("agentes_versoes").update({ status: "aprovada" }).eq("agente_id", ag.id).eq("versao", ag.versao_candidata);
      await s.from("agentes").update({ versao: ag.versao_candidata, instrucoes: ag.instrucoes_candidata, versao_candidata: null, instrucoes_candidata: null, pct_candidata: 0, teste_candidata: null, aprovado_por: prof.id, aprovado_em: agora, updated_at: agora }).eq("id", ag.id);
      await audit("AGENTE_VERSAO_CONCLUIDA", "agentes", null, { agente: ag.id, de: ag.versao, para: ag.versao_candidata });
      return json({ ok: true, versao: ag.versao_candidata });
    }
    if (b.acao === "ag_caso_salvar") {
      if (!eMedico(prof)) return json({ erro: "só médico ou diretor técnico cria casos-teste" }, 403);
      const esperado = String(b.esperado ?? "");
      if (!["responde", "fora_escopo", "precisa_profissional", "alerta", "cuidado", "nada"].includes(esperado)) return json({ erro: "resultado esperado inválido" }, 400);
      const lista = (v: unknown) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean);
      const reg = { agente_id: b.agente_id || null, nome: String(b.nome ?? "").trim(), entrada: String(b.entrada ?? "").trim(), esperado, deve_conter: lista(b.deve_conter), nao_deve_conter: lista(b.nao_deve_conter), critico: !!b.critico };
      if (!reg.nome || !reg.entrada) return json({ erro: "nome e mensagem de teste são obrigatórios" }, 400);
      const { data, error } = await s.from("ia_casos_teste").insert(reg).select().single();
      if (error) return json({ erro: error.message }, 400);
      await audit("CASO_TESTE_CRIADO", "ia_casos_teste", data.id, { agente: reg.agente_id, esperado });
      return json({ caso: data });
    }

    // ---------- Parceiros ----------
    if (b.acao === "par_listar") {
      const { data } = await s.from("parceiros").select("*").order("situacao").order("nome");
      return json({ parceiros: data });
    }
    if (b.acao === "par_salvar") {
      const reg = { nome: String(b.nome ?? "").trim(), areas: (b.areas ?? []).filter((a: string) => AREAS[a]), modalidade: b.modalidade, situacao: b.situacao ?? "em_negociacao", como_encaminhar: b.como_encaminhar ?? null, url: b.url ?? null, observacoes: b.observacoes ?? null };
      if (!reg.nome || !reg.areas.length) return json({ erro: "nome e ao menos uma área" }, 400);
      const q = b.id ? s.from("parceiros").update(reg).eq("id", b.id).select().single() : s.from("parceiros").insert(reg).select().single();
      const { data, error } = await q;
      if (error) return json({ erro: error.message }, 400);
      await audit("PARCEIRO_SALVO", "parceiros", data.id, { nome: reg.nome, situacao: reg.situacao });
      return json({ parceiro: data });
    }

    // ---------- Encaminhamentos e benefícios ----------
    if (b.acao === "enc_listar") {
      const [{ data: encs }, { data: ben }, { data: pars }] = await Promise.all([
        s.from("encaminhamentos").select("*, parceiros(nome), criador:criado_por(nome)").eq("paciente_id", b.paciente_id).order("created_at", { ascending: false }),
        s.from("paciente_beneficios").select("*").eq("paciente_id", b.paciente_id).maybeSingle(),
        s.from("parceiros").select("id, nome, areas, modalidade, situacao").neq("situacao", "inativo").order("nome"),
      ]);
      return json({ encaminhamentos: encs, beneficios: ben, parceiros: pars });
    }
    if (b.acao === "enc_criar") {
      if (!AREAS[b.area]) return json({ erro: "área inválida" }, 400);
      const motivo = String(b.motivo ?? "").trim();
      if (motivo.length < 5) return json({ erro: "descreva o motivo" }, 400);
      const { data: enc, error } = await s.from("encaminhamentos").insert({ paciente_id: b.paciente_id, parceiro_id: b.parceiro_id || null, area: b.area, motivo, criado_por: prof.id }).select("*, parceiros(nome)").single();
      if (error) return json({ erro: error.message }, 400);
      await audit("ENCAMINHAMENTO_CRIADO", "encaminhamentos", enc.id, { area: b.area, parceiro: enc.parceiros?.nome ?? null });
      let envio: { id?: string; erro?: string } | null = null;
      if (b.enviar) {
        const { data: p } = await s.from("pacientes").select("wa_id, nome").eq("id", b.paciente_id).single();
        const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", b.paciente_id).single();
        const dentro = conv?.ultima_entrada_em && Date.now() - new Date(conv.ultima_entrada_em).getTime() < 23.5 * 3600 * 1000;
        if (!dentro) return json({ encaminhamento: enc, aviso: "Encaminhamento criado, mas o paciente está fora da janela de 24 h: proponha quando ele escrever ou por modelo aprovado." });
        const nomePar = enc.parceiros?.nome ? ` com ${enc.parceiros.nome}` : "";
        const texto = `A equipe recomenda um acompanhamento de ${AREAS[b.area]}${nomePar}, como parte do seu cuidado. Para isso, precisamos compartilhar com o profissional parceiro só o necessário (nome, contato e o motivo do encaminhamento). Você aceita?`;
        envio = await enviarWA(p!.wa_id, { type: "interactive", interactive: { type: "button", body: { text: texto }, action: { buttons: [
          { type: "reply", reply: { id: `enc:s:${enc.id}`, title: "Aceito" } }, { type: "reply", reply: { id: `enc:n:${enc.id}`, title: "Prefiro não" } }, { type: "reply", reply: { id: "humano", title: "Tenho dúvidas" } }] } } });
        await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: envio.id, conteudo: texto, tipo: "interactive" });
      }
      return json({ encaminhamento: enc, erro_envio: envio?.erro ?? null });
    }
    if (b.acao === "enc_atualizar") {
      const upd: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (b.status) { if (!["proposto", "aceito", "recusado", "em_atendimento", "concluido", "cancelado"].includes(b.status)) return json({ erro: "situação inválida" }, 400); upd.status = b.status; }
      if (typeof b.retorno === "string") { upd.retorno = b.retorno.slice(0, 4000); upd.retorno_em = new Date().toISOString(); }
      const { error } = await s.from("encaminhamentos").update(upd).eq("id", b.id);
      if (error) return json({ erro: error.message }, 400);
      await audit("ENCAMINHAMENTO_ATUALIZADO", "encaminhamentos", b.id, { status: b.status ?? null, retorno: typeof b.retorno === "string" });
      return json({ ok: true });
    }
    if (b.acao === "benef_salvar") {
      const reg = { paciente_id: b.paciente_id, wellhub: b.wellhub ?? null, totalpass: b.totalpass ?? null, plano_terapia: b.plano_terapia ?? null, plano_nutricao: b.plano_nutricao ?? null, outro: b.outro ?? null, informado_em: new Date().toISOString(), informado_por: prof.id };
      const { error } = await s.from("paciente_beneficios").upsert(reg);
      if (error) return json({ erro: error.message }, 400);
      return json({ ok: true });
    }

    // ---------- Copiloto da enfermagem ----------
    if (b.acao === "enf_fila") {
      let q = s.from("v_enfermagem_fila").select("*").order("risco", { ascending: false }).limit(100);
      if (!b.incluir_teste) q = q.eq("teste", false);
      const { data, error } = await q;
      if (error) return json({ erro: error.message }, 400);
      const agora = new Date();
      return json({ fila: (data ?? []).map((l: LinhaFila & Record<string, unknown>) => ({ ...l, ...resumoCopiloto(l, agora) })) });
    }

    // ---------- Indicadores do modelo ----------
    if (b.acao === "indicadores_modelo") {
      const corte = new Date(Date.now() - 24 * 7 * 864e5).toISOString();
      const desde90 = new Date(Date.now() - 90 * 864e5).toISOString();
      const [{ data: pacs }, { data: saidas }, { data: cons }, { count: cuidado }] = await Promise.all([
        s.from("pacientes").select("id, etapa, data_inicio_tratamento, teste").not("data_inicio_tratamento", "is", null).lte("data_inicio_tratamento", corte).eq("teste", false),
        s.from("ia_saidas").select("categoria, status, created_at, validado_em").gte("created_at", desde90).limit(10000),
        s.from("consentimentos").select("aceito").eq("tipo", "uso_ia").gte("created_at", desde90),
        s.from("tarefas").select("id", { count: "exact", head: true }).eq("tipo", "saude_mental").gte("created_at", desde90),
      ]);
      const lista = [];
      for (const p of pacs ?? []) {
        const alvo = new Date(+new Date(p.data_inicio_tratamento) + 24 * 7 * 864e5).toISOString();
        const [{ data: pi }, { data: p24 }, { count: grave }] = await Promise.all([
          s.from("medidas").select("valor").eq("paciente_id", p.id).eq("tipo", "peso").order("medido_em").limit(1).maybeSingle(),
          s.from("medidas").select("valor").eq("paciente_id", p.id).eq("tipo", "peso").lte("medido_em", new Date(+new Date(alvo) + 14 * 864e5).toISOString()).order("medido_em", { ascending: false }).limit(1).maybeSingle(),
          s.from("eventos_adversos").select("id", { count: "exact", head: true }).eq("paciente_id", p.id).in("gravidade", ["grave", "sinal_alerta"]),
        ]);
        lista.push({ paciente_id: p.id, inicio: p.data_inicio_tratamento, ativo: ["em_tratamento", "manutencao"].includes(p.etapa), peso_inicial: pi ? Number(pi.valor) : null, peso_24s: p24 ? Number(p24.valor) : null, ea_grave: (grave ?? 0) > 0 });
      }
      const validadas = (saidas ?? []).filter((x) => ["aprovada", "editada", "recusada"].includes(x.status));
      const tempos = validadas.filter((x) => x.validado_em).map((x) => (+new Date(x.validado_em) - +new Date(x.created_at)) / 3600000).sort((a, b) => a - b);
      return json({
        indicador_guia: indicadorGuia(lista),
        ia: {
          saidas: saidas?.length ?? 0, diretas: (saidas ?? []).filter((x) => x.status === "direta").length,
          validadas: validadas.length, aprovadas_sem_edicao: validadas.filter((x) => x.status === "aprovada").length,
          editadas: validadas.filter((x) => x.status === "editada").length, recusadas: validadas.filter((x) => x.status === "recusada").length,
          pendentes: (saidas ?? []).filter((x) => x.status === "pendente").length,
          mediana_horas_validacao: tempos.length ? Math.round(tempos[Math.floor(tempos.length / 2)] * 10) / 10 : null,
        },
        consentimento_ia: { aceitos: (cons ?? []).filter((c) => c.aceito).length, recusas: (cons ?? []).filter((c) => !c.aceito).length },
        sinais_cuidado_90d: cuidado ?? 0,
      });
    }

    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    console.error("modelo", e);
    return json({ erro: (e as Error).message }, 500);
  }
});
