// Encaminhamento a especialista: resumo clínico a partir do prontuário, carta redigida por IA (rascunho) e carta padrão sem IA.
// A carta é sempre revisada e assinada pelo médico; a IA não cria diagnóstico, só organiza o que está registrado.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { gerarJSON, LLM_ATIVO } from "./llm.ts";
import { acharCid } from "./cid10.ts";

export const ESPECIALIDADES: Record<string, string> = {
  endocrinologia: "Endocrinologia", cardiologia: "Cardiologia", psiquiatria: "Psiquiatria", ginecologia_obstetricia: "Ginecologia e obstetrícia",
  oftalmologia: "Oftalmologia", gastroenterologia: "Gastroenterologia", hepatologia: "Hepatologia", nefrologia: "Nefrologia",
  cirurgia_bariatrica: "Cirurgia bariátrica e metabólica", sono: "Medicina do sono", ortopedia: "Ortopedia",
  nutricao: "Nutrição", psicologia: "Psicologia", exercicio: "Educação física", outra: "Outra especialidade",
};
export const DESTINOS: Record<string, string> = { parceiro: "profissional parceiro da Homie", rede_paciente: "rede do paciente (plano de saúde ou particular)", sus: "SUS (unidade de referência)", outro: "outro serviço" };
export const URGENCIAS: Record<string, string> = { rotina: "rotina", prioritario: "prioritário (até 30 dias)", urgente: "urgente (próximos dias)" };

type S = SupabaseClient<any, any, any>;
const ROTA: Record<string, string> = { urgencia: "urgência", bloqueado: "contraindicação à medicação", nao_elegivel: "sem indicação de medicação", consulta_sincrona: "consulta por vídeo", revisao_assincrona: "revisão médica" };

/** Fatos do prontuário que interessam ao especialista (sem identificar além do necessário). */
export async function resumoClinico(s: S, pid: string) {
  const [{ data: p }, { data: av }, { data: hist }, { data: ex }, { data: rx }, { data: pesos }, { data: rq }] = await Promise.all([
    s.from("pacientes").select("nome, sexo, data_nascimento, etapa").eq("id", pid).single(),
    s.from("avaliacoes").select("imc, rota, flags, cenarios, decisao_medica, created_at").eq("paciente_id", pid).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    s.from("historico").select("tipo, descricao, codigo, status").eq("paciente_id", pid).eq("status", "ativo"),
    s.from("exames").select("exame, valor, unidade, referencia, data_coleta, nivel").eq("paciente_id", pid).eq("status", "confirmado").order("data_coleta", { ascending: false }).limit(40),
    s.from("receitas").select("farmaco, esquema, status, created_at").eq("paciente_id", pid).neq("status", "cancelada").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    s.from("medidas").select("valor, medido_em").eq("paciente_id", pid).eq("tipo", "peso").order("medido_em", { ascending: true }),
    s.from("respostas_questionario").select("respostas").eq("paciente_id", pid).eq("questionario_id", "triagem_inicial").order("iniciado_em", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const r = (rq?.respostas ?? {}) as Record<string, unknown>;
  const idade = typeof r.idade === "number" ? r.idade : p?.data_nascimento ? Math.floor((Date.now() - new Date(p.data_nascimento).getTime()) / 31557600000) : null;
  const porTipo = (t: string) => (hist ?? []).filter((h) => h.tipo === t).map((h) => h.codigo ? `${h.descricao} (CID-10 ${h.codigo})` : h.descricao);
  const vistos = new Set<string>();
  const exames = (ex ?? []).filter((e) => { const k = String(e.exame).toLowerCase(); if (vistos.has(k)) return false; vistos.add(k); return true; })
    .map((e) => `${e.exame}: ${e.valor}${e.unidade ? " " + e.unidade : ""}${e.referencia ? ` (ref. ${e.referencia})` : ""}${e.data_coleta ? `, ${new Date(e.data_coleta + "T12:00:00").toLocaleDateString("pt-BR")}` : ""}${["alterado", "critico"].includes(String(e.nivel)) ? " [alterado]" : ""}`);
  const pIni = pesos?.[0]?.valor, pAtu = pesos?.length ? pesos[pesos.length - 1].valor : (r.peso_kg as number | undefined);
  return {
    nome: p?.nome ?? "Paciente", sexo: p?.sexo ?? (r.sexo as string) ?? null, idade, etapa: p?.etapa ?? null,
    imc: av?.imc ?? null, triagem: av ? ROTA[av.rota] ?? av.rota : null,
    alertas: (av?.flags ?? []).map((f: { descricao?: string; codigo: string }) => String(f.descricao ?? f.codigo).split(/[:.]/)[0].trim()),
    gestacao: r.gestacao && r.gestacao !== "nenhuma" ? String(r.gestacao) : null,
    problemas: porTipo("problema"), medicamentos: porTipo("medicamento"), alergias: porTipo("alergia"), cirurgias: porTipo("cirurgia"), antecedentes: porTipo("antecedente_familiar"),
    exames, tratamento_atual: rx ? `${rx.farmaco}${(rx.esquema as Record<string, unknown>)?.dose_atual_mg ? `, ${(rx.esquema as Record<string, unknown>).dose_atual_mg} mg` : ""}` : null,
    peso: pAtu ? `${pAtu} kg${pIni && pIni !== pAtu ? ` (inicial ${pIni} kg)` : ""}` : null,
  };
}
export type Resumo = Awaited<ReturnType<typeof resumoClinico>>;

const lista = (xs: string[]) => xs.length ? xs.map((x) => `- ${x}`).join("\n") : "- Nada registrado.";

/** Carta montada só com o que está no prontuário (usada quando a IA está desligada ou falha). */
export function cartaPadrao(r: Resumo, e: { especialidade: string; motivo: string; pergunta?: string | null; urgencia: string; cids?: string[] }) {
  const cids = (e.cids ?? []).map((c) => { const x = acharCid(c); return x ? `${x.codigo} ${x.descricao}` : c; });
  return [
    `Ao(À) colega de ${ESPECIALIDADES[e.especialidade] ?? e.especialidade},`,
    `Encaminho ${r.nome}${r.idade ? `, ${r.idade} anos` : ""}${r.sexo ? `, sexo ${r.sexo === "F" ? "feminino" : "masculino"}` : ""}, em acompanhamento na clínica para cuidado do peso, para avaliação especializada (${URGENCIAS[e.urgencia] ?? e.urgencia}).`,
    `Motivo do encaminhamento:\n${e.motivo}`,
    e.pergunta ? `Pergunta ao especialista:\n${e.pergunta}` : "",
    `Resumo clínico:\n${[r.imc ? `IMC ${String(r.imc).replace(".", ",")}` : "", r.peso ? `peso ${r.peso}` : "", r.gestacao ? `situação gestacional: ${r.gestacao}` : "", r.triagem ? `triagem: ${r.triagem}` : ""].filter(Boolean).join("; ") || "sem dados antropométricos registrados"}.`,
    cids.length ? `Hipóteses / CID-10:\n${lista(cids)}` : "",
    `Problemas de saúde:\n${lista(r.problemas)}`,
    `Medicamentos em uso:\n${lista([...(r.tratamento_atual ? [r.tratamento_atual + " (prescrito pela clínica)"] : []), ...r.medicamentos])}`,
    `Alergias:\n${lista(r.alergias)}`,
    r.exames.length ? `Exames recentes:\n${lista(r.exames.slice(0, 15))}` : "",
    "Agradeço a avaliação e fico à disposição para discutir o caso. Peço, se possível, contra-referência com a conduta proposta.",
  ].filter(Boolean).join("\n\n");
}

/** Rascunho por IA: organiza e escreve em linguagem médica, sem acrescentar fatos. Cai na carta padrão se a IA não responder. */
export async function rascunharCarta(r: Resumo, e: { especialidade: string; motivo: string; pergunta?: string | null; urgencia: string; cids?: string[] }): Promise<{ carta: string; ia: boolean }> {
  const padrao = cartaPadrao(r, e);
  if (!LLM_ATIVO) return { carta: padrao, ia: false };
  const system = `Você redige cartas de encaminhamento médico em português do Brasil para um médico assinar.
Use SOMENTE os fatos fornecidos. Não invente diagnósticos, exames, doses ou datas. Não use o nome de marcas comerciais de medicamentos se o dado vier como princípio ativo.
Tom: formal, objetivo, entre colegas. Estrutura: saudação ao colega da especialidade; identificação breve (nome, idade, sexo) e contexto do acompanhamento;
motivo do encaminhamento; pergunta clínica ao especialista; resumo clínico relevante para ESTA especialidade (selecione o que importa); medicamentos e alergias;
exames relevantes (destaque os alterados); pedido de contra-referência. No máximo 350 palavras. Sem assinatura (o sistema acrescenta).
Responda SOMENTE JSON: {"carta": "texto com parágrafos separados por linha em branco"}`;
  const user = JSON.stringify({ especialidade: ESPECIALIDADES[e.especialidade] ?? e.especialidade, urgencia: URGENCIAS[e.urgencia] ?? e.urgencia, motivo: e.motivo, pergunta: e.pergunta ?? null,
    cid10: (e.cids ?? []).map((c) => { const x = acharCid(c); return x ? `${x.codigo} ${x.descricao}` : c; }), paciente: r });
  try {
    const { dados } = await gerarJSON<{ carta: string }>(system, user, 1600);
    const carta = String(dados?.carta ?? "").trim();
    return carta.length > 120 ? { carta, ia: true } : { carta: padrao, ia: false };
  } catch { return { carta: padrao, ia: false }; }
}
