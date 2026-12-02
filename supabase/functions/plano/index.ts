/**
 * Plano terapêutico do paciente.
 * Console (login do profissional; permissão por ação, ver _shared/acesso.ts):
 *  rascunho        { paciente_id }                     → monta as seções pelos dados do prontuário (novo rascunho)
 *  personalizar    { plano_id }                        → IA sugere abertura, micro-hábitos e estratégias (vai para revisão)
 *  salvar          { plano_id, secoes, personalizacao }→ equipe marca/desmarca etapas e edita textos
 *  publicar        { plano_id, enviar?: true }         → médico ou diretor técnico publica e envia o link pelo WhatsApp
 *  revogar         { plano_id }                        → invalida o link
 *  ultimo          { paciente_id }                     → plano vigente e rascunho mais recente
 *  conteudos       {}                                  → biblioteca de vídeos e materiais
 *  conteudo_verificar { url }                         → confere o link (YouTube: oEmbed com título e canal)
 *  conteudo_salvar { conteudo, verificado? }          → cria/edita item da curadoria (sempre volta a rascunho)
 *  conteudo_status { id, status }                      → aprovar/arquivar conteúdo (diretor técnico)
 * Paciente (sem login; link com token aleatório, revogável e com validade):
 *  ver    { token }                 → plano publicado (só seções incluídas, só o primeiro nome)
 *  marcar { token, item, feito }    → marca um compromisso do checklist
 */
import { db, json, horasDepois } from "../_shared/db.ts";
import { exigir } from "../_shared/acesso.ts";
import { montarSecoes, promptPersonalizacao, versaoPaciente, novoToken, type DadosPlano, type Secao, type Conteudo } from "../_shared/plano.ts";
import { gerarJSON, MODELO_CLINICO, LLM_ATIVO } from "../_shared/llm.ts";
import * as wa from "../_shared/whatsapp.ts";
import type { Farmaco } from "../_shared/seguimento.ts";

const corsPublico = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-prototipo-token", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const resp = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsPublico, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const URL_PLANO = Deno.env.get("PLANO_URL_BASE") ?? "https://clinica.healthops.com.br/plano.html";
const VALIDADE_DIAS = 180;
const faseCuradoria = (etapa: string | null) => etapa === "manutencao" ? "manutencao" : etapa === "em_tratamento" ? "tratamento" : etapa === "pausado" || etapa === "encerrado" ? "sem_medicacao" : "avaliacao";

// deno-lint-ignore no-explicit-any
type S = any;

async function dadosDoPaciente(s: S, pid: string): Promise<DadosPlano> {
  const [{ data: p }, { data: av }, { data: rq }, { data: rx }, { data: peso }, { count: nEx }, { data: seg }, { data: cont }] = await Promise.all([
    s.from("pacientes").select("nome, sexo, data_nascimento, etapa").eq("id", pid).single(),
    s.from("avaliacoes").select("imc, escores, cenarios, plano_multidisciplinar, salvaguardas_bloqueantes").eq("paciente_id", pid).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    s.from("respostas_questionario").select("respostas").eq("paciente_id", pid).eq("questionario_id", "triagem_inicial").order("iniciado_em", { ascending: false }).limit(1).maybeSingle(),
    s.from("receitas").select("farmaco, esquema, status").eq("paciente_id", pid).neq("status", "cancelada").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    s.from("medidas").select("valor").eq("paciente_id", pid).eq("tipo", "peso").order("medido_em", { ascending: false }).limit(1).maybeSingle(),
    s.from("arquivos").select("id", { count: "exact", head: true }).eq("paciente_id", pid).eq("tipo", "exame"),
    s.from("seguimentos").select("tipo, agendado_para").eq("paciente_id", pid).eq("status", "agendado").order("agendado_para").limit(3),
    s.from("conteudos_educativos").select("id, titulo, fonte, tipo, url, descricao, parceiro, pilar, formato, duracao_min, fases, estagios, objetivo, idioma, onde_acessar, gratuito, video_id, avisos, motivo_curadoria").eq("status", "aprovado"),
  ]);
  const r = (rq?.respostas ?? {}) as Record<string, unknown>;
  const estilo = (r.estilo ?? {}) as Record<string, number | string>;
  const esc = (av?.escores ?? {}) as Record<string, unknown>;
  const idade = typeof r.idade === "number" ? r.idade : p?.data_nascimento ? Math.floor((Date.now() - new Date(p.data_nascimento).getTime()) / 31557600000) : null;
  const esquema = (rx?.esquema ?? {}) as Record<string, unknown>;
  return {
    primeiro_nome: String(p?.nome ?? "").trim().split(/\s+/)[0] || "Olá",
    idade, sexo: p?.sexo ?? (r.sexo as string) ?? null,
    peso_kg: peso?.valor != null ? Number(peso.valor) : (r.peso_kg as number) ?? null, imc: av?.imc ?? null,
    objetivo: (estilo.objetivo as string) || null,
    atividade_min: (estilo.atividade_min_semana as number) ?? null, resistido_vezes: (estilo.resistido_vezes_semana as number) ?? null, proteina_refeicoes: (estilo.proteina_refeicoes as number) ?? null,
    tabagismo: (r.tabagismo as string) ?? null,
    auditc_total: Array.isArray(r.auditc) ? (r.auditc as number[]).reduce((a, b) => a + (Number(b) || 0), 0) : null,
    phq: (esc.phq9 as number) ?? null, stopbang_alto: (esc.stopbang_alto_risco as boolean) ?? null, sarcf_positivo: (esc.sarcf_positivo as boolean) ?? null,
    gi_previo: (r.gi_previo as string[]) ?? [], tentativas: (r.tentativas_previas as string[]) ?? [], reganho: (r.reganho_previo as string) ?? null,
    comorbidades: (r.comorbidades as string[]) ?? [],
    gestacao: (r.gestacao as string) ?? null,
    farmaco: (rx?.farmaco as Farmaco) ?? null, dose_inicial_mg: (esquema.dose_inicial_mg as number) ?? null, dia_aplicacao: (esquema.dia_aplicacao as string) ?? null,
    plano_multidisciplinar: av?.plano_multidisciplinar ?? [],
    estagio_alimentacao: ((r.prochaska as Record<string, string>)?.alimentacao as never) ?? null, estagio_atividade: ((r.prochaska as Record<string, string>)?.atividade as never) ?? null,
    exames_pendentes: ((av?.salvaguardas_bloqueantes ?? []) as string[]).includes("exames_antes_da_receita") && !nEx,
    proximos: (seg ?? []).map((x: { tipo: string; agendado_para: string }) => ({ tipo: x.tipo.replace(/_/g, " "), quando: new Date(x.agendado_para).toLocaleDateString("pt-BR") })),
    fase: faseCuradoria(p?.etapa ?? null),
    conteudos: (cont ?? []) as Conteudo[],
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsPublico });
  const b = await req.json().catch(() => ({}));
  const s = db();
  const acao = String(b.acao ?? "");

  try {
    // ---------- paciente (link) ----------
    if (acao === "ver" || acao === "marcar") {
      const token = String(b.token ?? "");
      if (!/^[a-f0-9]{48}$/.test(token)) return resp({ erro: "link inválido" }, 404);
      const { data: pl } = await s.from("planos_terapeuticos").select("*").eq("token_publico", token).eq("status", "publicado").maybeSingle();
      if (!pl || (pl.token_expira_em && new Date(pl.token_expira_em) < new Date())) return resp({ erro: "Este link expirou. Peça um novo no WhatsApp: digite *plano*." }, 404);
      if (acao === "marcar") {
        const chk = ((pl.secoes as Secao[]).find((x) => x.id === "compromissos")?.conteudo.checklist ?? []).map((c) => c.id);
        if (!chk.includes(String(b.item))) return resp({ erro: "item inválido" }, 400);
        await s.from("plano_marcacoes").upsert({ plano_id: pl.id, item: String(b.item), feito: !!b.feito, marcado_em: new Date().toISOString() });
        return resp({ ok: true });
      }
      const [{ data: p }, { data: prof }, { data: mk }] = await Promise.all([
        s.from("pacientes").select("nome").eq("id", pl.paciente_id).single(),
        pl.publicado_por ? s.from("profissionais").select("nome, conselho, registro, uf").eq("id", pl.publicado_por).single() : Promise.resolve({ data: null }),
        s.from("plano_marcacoes").select("item, feito").eq("plano_id", pl.id),
      ]);
      await s.from("planos_terapeuticos").update({ aberturas: (pl.aberturas ?? 0) + 1, ...(pl.visto_em ? {} : { visto_em: new Date().toISOString() }) }).eq("id", pl.id);
      return resp(versaoPaciente(pl, {
        primeiro_nome: String(p?.nome ?? "").split(/\s+/)[0] || "",
        profissional: prof ? `${prof.nome}${prof.conselho ? ` · ${prof.conselho} ${prof.registro}-${prof.uf}` : ""}` : null,
        marcacoes: Object.fromEntries((mk ?? []).map((m: { item: string; feito: boolean }) => [m.item, m.feito])),
      }));
    }

    // ---------- console ----------
    const ex = await exigir(req, "plano", acao);
    if ("erro" in ex) return json({ erro: ex.erro }, ex.status);
    const prof = ex.ses.prof;
    const audit = (a: string, id: string | null, dados: unknown) => s.from("auditoria").insert({ acao: a, tabela: "planos_terapeuticos", registro_id: id, dados: { ...(dados as object), profissional: prof.id } });

    if (acao === "ultimo") {
      // histórico completo de versões (linha do tempo do plano), com quem montou e quem publicou
      const { data } = await s.from("planos_terapeuticos").select("*, autor:criado_por(nome), publicador:publicado_por(nome)").eq("paciente_id", b.paciente_id).order("versao", { ascending: false }).limit(50);
      const { data: mk } = data?.length ? await s.from("plano_marcacoes").select("plano_id, item, feito, marcado_em").in("plano_id", data.map((x: { id: string }) => x.id)) : { data: [] };
      return json({ planos: data ?? [], marcacoes: mk ?? [], ia_disponivel: LLM_ATIVO, url_base: URL_PLANO });
    }

    if (acao === "rascunho") {
      const d = await dadosDoPaciente(s, b.paciente_id);
      const { data: ult } = await s.from("planos_terapeuticos").select("versao").eq("paciente_id", b.paciente_id).order("versao", { ascending: false }).limit(1).maybeSingle();
      await s.from("planos_terapeuticos").delete().eq("paciente_id", b.paciente_id).eq("status", "rascunho");
      const { data: pl, error } = await s.from("planos_terapeuticos").insert({ paciente_id: b.paciente_id, versao: (ult?.versao ?? 0) + 1, secoes: montarSecoes(d), criado_por: prof.id }).select().single();
      if (error) return json({ erro: error.message }, 400);
      await audit("PLANO_RASCUNHO", pl.id, {});
      return json({ plano: pl, ia_disponivel: LLM_ATIVO });
    }

    if (acao === "personalizar") {
      const { data: pl } = await s.from("planos_terapeuticos").select("*").eq("id", b.plano_id).single();
      if (!pl || pl.status !== "rascunho") return json({ erro: "só rascunhos podem ser personalizados" }, 400);
      if (!LLM_ATIVO) return json({ erro: "IA desligada nesta instalação (ANTHROPIC_API_KEY)" }, 400);
      const d = await dadosDoPaciente(s, pl.paciente_id);
      const { system, user } = promptPersonalizacao(d);
      const { dados, bruto } = await gerarJSON<{ abertura?: string; micro_habitos?: { texto: string; pilar: string }[]; estrategias?: string[]; obstaculos?: { obstaculo: string; plano: string }[] }>(system, user, 3000);
      await s.from("interacoes_ia").insert({ finalidade: "personalizar_plano", modelo: MODELO_CLINICO, entrada: user.slice(0, 1500), saida: dados ?? { bruto } });
      if (!dados) return json({ erro: "A IA não respondeu no formato esperado. Tente de novo ou siga sem ela." }, 502);
      const secoes = (pl.secoes as Secao[]).map((x) => {
        if (x.id === "compromissos" && dados.micro_habitos?.length) {
          const novos = dados.micro_habitos.slice(0, 5).map((m, i) => ({ id: `ia${i + 1}`, texto: String(m.texto).slice(0, 80), pilar: m.pilar as never }));
          return { ...x, conteudo: { ...x.conteudo, checklist: [...novos, ...(x.conteudo.checklist ?? []).filter((c) => !c.id.startsWith("ia"))].slice(0, 8) } };
        }
        return x;
      });
      const personalizacao = { ...(pl.personalizacao ?? {}), abertura: dados.abertura ?? null, estrategias: dados.estrategias ?? [], obstaculos: dados.obstaculos ?? [], origem: "ia", revisado: false };
      await s.from("planos_terapeuticos").update({ secoes, personalizacao, ia_usada: true, updated_at: new Date().toISOString() }).eq("id", pl.id);
      await audit("PLANO_IA", pl.id, {});
      return json({ ok: true, personalizacao, secoes });
    }

    if (acao === "salvar") {
      const { data: pl } = await s.from("planos_terapeuticos").select("status, secoes").eq("id", b.plano_id).single();
      if (!pl || pl.status !== "rascunho") return json({ erro: "só rascunhos podem ser editados; gere um novo rascunho" }, 400);
      const atuais = pl.secoes as Secao[];
      const recebidas = Array.isArray(b.secoes) ? b.secoes as Secao[] : atuais;
      // Seções obrigatórias (abertura, sinais de alerta) não podem ser excluídas
      const secoes = recebidas.map((x) => { const orig = atuais.find((o) => o.id === x.id); return orig?.obrigatoria ? { ...x, incluir: true, obrigatoria: true } : x; });
      await s.from("planos_terapeuticos").update({ secoes, personalizacao: { ...(b.personalizacao ?? {}), revisado: true, revisado_por: prof.id }, updated_at: new Date().toISOString() }).eq("id", b.plano_id);
      await audit("PLANO_SALVO", b.plano_id, { incluidas: secoes.filter((x) => x.incluir).map((x) => x.id) });
      return json({ ok: true });
    }

    if (acao === "publicar") {
      const { data: pl } = await s.from("planos_terapeuticos").select("*").eq("id", b.plano_id).single();
      if (!pl || pl.status !== "rascunho") return json({ erro: "plano já publicado ou inexistente" }, 400);
      if (pl.ia_usada && !pl.personalizacao?.revisado) return json({ erro: "Revise e salve o texto sugerido pela IA antes de publicar." }, 400);
      await s.from("planos_terapeuticos").update({ status: "substituido", token_publico: null }).eq("paciente_id", pl.paciente_id).eq("status", "publicado");
      const token = novoToken();
      await s.from("planos_terapeuticos").update({ status: "publicado", token_publico: token, token_expira_em: horasDepois(VALIDADE_DIAS * 24), publicado_por: prof.id, publicado_em: new Date().toISOString() }).eq("id", pl.id);
      await audit("PLANO_PUBLICADO", pl.id, { versao: pl.versao });
      const link = `${URL_PLANO}#${token}`;
      let envio: unknown = null;
      if (b.enviar !== false) {
        const { data: p } = await s.from("pacientes").select("wa_id, nome").eq("id", pl.paciente_id).single();
        const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", pl.paciente_id).single();
        const nome = String(p?.nome ?? "").split(/\s+/)[0];
        const texto = `${nome ? nome + ", s" : "S"}eu plano de cuidado está pronto! Ele reúne suas metas, o passo a passo de cada semana e conteúdos para te ajudar. Guarde este link: você também encontra no menu > Meu plano.`;
        const r = wa.dentroJanela24h(conv?.ultima_entrada_em) ? await wa.ctaUrl(p!.wa_id, texto, "Abrir meu plano", link) : await wa.template(p!.wa_id, "plano_disponivel", [nome || "tudo bem"]);
        if (conv) await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto, payload: r.body ?? null, tipo: "interactive" });
        envio = { ok: !r.erro, erro: r.erro ?? null, via: wa.dentroJanela24h(conv?.ultima_entrada_em) ? "link" : "template" };
      }
      return json({ ok: true, link, envio });
    }

    if (acao === "revogar") {
      await s.from("planos_terapeuticos").update({ status: "revogado", token_publico: null }).eq("id", b.plano_id);
      await audit("PLANO_REVOGADO", b.plano_id, {});
      return json({ ok: true });
    }

    if (acao === "conteudos") {
      const { data } = await s.from("conteudos_educativos").select("*").order("pilar");
      return json({ conteudos: data ?? [] });
    }
    if (acao === "conteudo_verificar") {
      // Confere se o link existe; para YouTube usa o oEmbed oficial (título, canal, miniatura), sem chave de API
      const url = String(b.url ?? "").trim();
      if (!/^https:\/\//.test(url)) return json({ erro: "use um link https" }, 400);
      const yt = url.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})/);
      try {
        if (yt) {
          const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + yt[1])}`);
          if (!r.ok) return json({ ok: false, motivo: r.status === 404 || r.status === 401 ? "vídeo inexistente, privado ou com incorporação bloqueada" : `YouTube respondeu ${r.status}` });
          const o = await r.json();
          return json({ ok: true, tipo: "video", video_id: yt[1], titulo: o.title ?? null, fonte: o.author_name ?? null, url: "https://www.youtube.com/watch?v=" + yt[1] });
        }
        const r = await fetch(url, { method: "GET", redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (curadoria Homie)" } });
        const html = r.ok ? (await r.text()).slice(0, 200000) : "";
        const tit = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] ?? html.match(/<title[^>]*>([^<]{3,200})<\/title>/i)?.[1] ?? null;
        return json({ ok: r.ok, status: r.status, titulo: tit ? tit.trim() : null, motivo: r.ok ? null : `o site respondeu ${r.status}` });
      } catch (e) { return json({ ok: false, motivo: "não foi possível acessar o link: " + (e as Error).message }); }
    }
    if (acao === "conteudo_salvar") {
      const c = b.conteudo ?? {};
      const TIPOS = ["video", "playlist", "canal", "material", "podcast", "parceiro", "palestra", "documentario", "filme", "serie", "livro", "artigo"];
      const PILARES = ["alimentacao", "atividade_fisica", "sono", "estresse_saude_mental", "substancias", "relacoes", "tratamento", "obesidade", "habitos"];
      const txt = (v: unknown, n = 300) => (v == null || String(v).trim() === "" ? null : String(v).trim().slice(0, n));
      const lista = (v: unknown, ok: string[]) => (Array.isArray(v) ? v.filter((x) => ok.includes(String(x))) : []);
      if (!txt(c.titulo) || !txt(c.url, 600) || !/^https:\/\//.test(String(c.url))) return json({ erro: "título e link (https) são obrigatórios" }, 400);
      if (!TIPOS.includes(c.tipo) || !PILARES.includes(c.pilar)) return json({ erro: "tipo ou pilar inválido" }, 400);
      if (c.formato && !["curto", "medio", "longo"].includes(c.formato)) return json({ erro: "formato inválido" }, 400);
      if (!txt(c.motivo_curadoria, 400)) return json({ erro: "explique por que este conteúdo ajuda o paciente (motivo da curadoria)" }, 400);
      const yt = String(c.url).match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})/);
      const reg = {
        titulo: txt(c.titulo, 200), fonte: txt(c.fonte, 200) ?? "", tipo: c.tipo, url: txt(c.url, 600), descricao: txt(c.descricao, 400), pilar: c.pilar, parceiro: !!c.parceiro,
        formato: c.formato || null, duracao_min: c.duracao_min ? Math.max(1, Math.min(3000, Math.round(Number(c.duracao_min)))) : null,
        fases: lista(c.fases, ["avaliacao", "tratamento", "manutencao", "sem_medicacao"]), estagios: lista(c.estagios, ["pre_contemplacao", "contemplacao", "preparacao", "acao", "manutencao"]),
        objetivo: ["aprender", "praticar", "inspirar"].includes(c.objetivo) ? c.objetivo : null, idioma: ["pt-BR", "legendado", "en"].includes(c.idioma) ? c.idioma : null,
        onde_acessar: txt(c.onde_acessar, 200), gratuito: typeof c.gratuito === "boolean" ? c.gratuito : null, video_id: yt ? yt[1] : null,
        avisos: txt(c.avisos, 400), motivo_curadoria: txt(c.motivo_curadoria, 400), curado_por: prof.id,
        // qualquer edição volta para rascunho: só o médico/diretor técnico aprova o que o paciente vê
        status: "rascunho", aprovado_por: null, aprovado_em: null, verificado_em: b.verificado ? new Date().toISOString().slice(0, 10) : null,
      };
      const id = txt(c.id, 80) ?? (c.tipo + "-" + String(c.titulo).toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) + "-" + crypto.randomUUID().slice(0, 4));
      const r = await s.from("conteudos_educativos").upsert({ id, ...reg }).select("id").single();
      if (r.error) return json({ erro: r.error.message }, 400);
      await s.from("auditoria").insert({ acao: "CONTEUDO_SALVO", tabela: "conteudos_educativos", dados: { id, profissional: prof.id } });
      return json({ ok: true, id });
    }
    if (acao === "conteudo_status") {
      if (!["aprovado", "arquivado", "rascunho"].includes(b.status)) return json({ erro: "status inválido" }, 400);
      const upd: Record<string, unknown> = { status: b.status };
      if (b.status === "aprovado") Object.assign(upd, { aprovado_por: prof.id, aprovado_em: new Date().toISOString(), verificado_em: new Date().toISOString().slice(0, 10) });
      await s.from("conteudos_educativos").update(upd).eq("id", b.id);
      await s.from("auditoria").insert({ acao: "CONTEUDO_STATUS", tabela: "conteudos_educativos", dados: { id: b.id, status: b.status, profissional: prof.id } });
      return json({ ok: true });
    }
    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    console.error("plano", e);
    return resp({ erro: "erro interno" }, 500);
  }
});
