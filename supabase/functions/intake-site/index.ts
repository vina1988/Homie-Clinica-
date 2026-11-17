/**
 * Entrada pelo site boltsaude.com.br. O paciente preenche o questionário no site e chega à plataforma por aqui.
 *
 * POST (servidor do site → esta função), assinado com HMAC-SHA256 do corpo em `x-bolt-signature` (SITE_WEBHOOK_SECRET).
 * {
 *   "lead_id": "abc123", "telefone": "5511999999999", "nome": "...", "email": "...", "data_nascimento": "1984-05-02",
 *   "consentimentos": { "lgpd_dados_saude": true, "telessaude": true, "comunicacao_whatsapp": true, "uso_ia": true,
 *                       "versao_termos": "v1", "aceito_em": "2026-11-20T13:00:00Z", "ip": "..." },
 *   "respostas": { ...campos do questionário do site (ver mapa-site.ts) }
 * }
 * Sem consentimento LGPD e opt-in de WhatsApp, a função recusa: a Meta exige opt-in para a empresa iniciar a conversa.
 */
import { db, json, horasDepois } from "../_shared/db.ts";
import * as wa from "../_shared/whatsapp.ts";
import { mapearSite } from "../_shared/mapa-site.ts";
import { TRIAGEM_INICIAL, itensFaltantes } from "../_shared/questionarios.ts";
import { registrarAvaliacaoInicial } from "../_shared/fluxo.ts";

const DT = Deno.env.get("DIRETOR_TECNICO_APRESENTACAO") ?? "Diretor técnico: [nome], CRM-[UF] [número]";

async function assinaturaOk(req: Request, corpo: string) {
  const secret = Deno.env.get("SITE_WEBHOOK_SECRET"); if (!secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(corpo)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  const rec = req.headers.get("x-bolt-signature") ?? "";
  if (rec.length !== hex.length) return false;
  let d = 0; for (let i = 0; i < hex.length; i++) d |= hex.charCodeAt(i) ^ rec.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "método" }, 405);
  const corpo = await req.text();
  if (!(await assinaturaOk(req, corpo))) return json({ erro: "assinatura inválida" }, 401);
  const b = JSON.parse(corpo);
  const c = b.consentimentos ?? {};
  if (!c.lgpd_dados_saude || !c.comunicacao_whatsapp) return json({ erro: "consentimento LGPD e opt-in de WhatsApp são obrigatórios" }, 422);
  const waId = String(b.telefone ?? "").replace(/\D/g, "");
  if (waId.length < 12) return json({ erro: "telefone inválido (use DDI+DDD+número)" }, 422);

  const s = db();
  const { data: pac, error } = await s.from("pacientes").upsert({
    wa_id: waId, nome: b.nome ?? null, email: b.email ?? null, data_nascimento: b.data_nascimento ?? null, etapa: "triagem",
  }, { onConflict: "wa_id" }).select().single();
  if (error) return json({ erro: error.message }, 400);

  // Consentimentos coletados no site (evidência: versão, data, IP, lead)
  const evid = { canal: "site", lead_id: b.lead_id, aceito_em: c.aceito_em, ip: c.ip };
  const tipos: [string, boolean][] = [["lgpd_dados_saude", !!c.lgpd_dados_saude], ["comunicacao_whatsapp", !!c.comunicacao_whatsapp], ["telessaude", !!c.telessaude], ["uso_ia", !!c.uso_ia]];
  await s.from("consentimentos").insert(tipos.filter(([, v]) => v).map(([tipo, aceito]) => ({ paciente_id: pac.id, tipo, aceito, versao_termo: c.versao_termos ?? "site", canal: "site", evidencia: evid })));

  // Respostas do site → motor. Preferência de remédio fica isolada e não chega ao motor nem ao médico.
  const { respostas, bloqueados, naoMapeados } = mapearSite(b.respostas ?? {});
  if (b.data_nascimento && respostas.idade === undefined) {
    respostas.idade = Math.floor((Date.now() - new Date(b.data_nascimento).getTime()) / (365.25 * 86400000));
  }
  const { data: resp } = await s.from("respostas_questionario").insert({
    paciente_id: pac.id, questionario_id: TRIAGEM_INICIAL.id, questionario_versao: TRIAGEM_INICIAL.versao,
    respostas: { ...respostas, _origem: "site", _lead_id: b.lead_id, _site_nao_mapeado: naoMapeados, _site_bloqueado_auditoria: Object.keys(bloqueados) },
  }).select().single();
  if (Object.keys(bloqueados).length) {
    await s.from("auditoria").insert({ acao: "SITE_COLETOU_PREFERENCIA_DE_FARMACO", tabela: "respostas_questionario", registro_id: resp.id, dados: { campos: Object.keys(bloqueados) } });
  }

  const faltam = itensFaltantes(TRIAGEM_INICIAL, respostas);
  let { data: conv } = await s.from("conversas").select("*").eq("paciente_id", pac.id).maybeSingle();
  if (!conv) ({ data: conv } = await s.from("conversas").insert({ paciente_id: pac.id }).select().single());

  let resultado = null;
  if (!faltam.length) {
    // Questionário do site completo: o médico já pode revisar. O WhatsApp só confirma o canal.
    const reg = await registrarAvaliacaoInicial(s, pac.id, resp.id, respostas);
    resultado = { rota: reg.resultado.rota, avaliacao_id: reg.avaliacaoId };
    await s.from("conversas").update({ estado: "aguardando_medico", contexto: {} }).eq("id", conv.id);
  } else {
    await s.from("conversas").update({ estado: "boas_vindas_site", contexto: { qid: TRIAGEM_INICIAL.id, resposta_id: resp.id, respostas, tentativas: 0 } }).eq("id", conv.id);
  }

  // Mensagem iniciada pela empresa: só com template aprovado (opt-in coletado no site)
  const primeiro = (b.nome ?? "").split(" ")[0] || "tudo bem";
  const r = await wa.template(waId, "boas_vindas_site", [primeiro, DT]);
  await s.from("mensagens").insert({ conversa_id: conv.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: `[template boas_vindas_site] ${primeiro}` });
  if (r.erro) await s.from("tarefas").insert({ paciente_id: pac.id, tipo: "escalonamento_conversa", prioridade: "alta", sla_ate: horasDepois(2), descricao: `Falha ao enviar boas-vindas pelo WhatsApp: ${r.erro}` });

  return json({ paciente_id: pac.id, itens_faltantes: faltam.map((i) => i.id), avaliacao: resultado });
});
