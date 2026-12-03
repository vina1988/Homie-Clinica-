// Triagem v4: mesmas rotas do motor que a v3, menos perguntas, listas com "0" e títulos dentro do limite do WhatsApp
import { test } from "node:test";
import assert from "node:assert/strict";
import { TRIAGEM_INICIAL, TRIAGEM_INICIAL_V3, COMPLEMENTO_PERFIL, proximoItem, registrarResposta, setCampo, type Item, type Questionario } from "../supabase/functions/_shared/questionarios.ts";
import { avaliarInicial, type Respostas } from "../supabase/functions/_shared/engine.ts";

type Persona = { base: Record<string, unknown>; v4: Record<string, unknown>; nome: string };
/** Percorre o questionário como o WhatsApp faria; quem responde é a persona (por id do item), com padrão "não/nenhum". */
function percorrer(q: Questionario, resp0: Record<string, unknown>, porId: Record<string, unknown>) {
  const resp = structuredClone(resp0); let i = proximoItem(q, -1, resp), n = 0;
  while (i >= 0 && n < 200) {
    const it: Item = q.itens[i]; n++;
    let v = it.id in porId ? porId[it.id] : padrao(it, resp);
    registrarResposta(it, resp, v);
    i = proximoItem(q, i, resp);
  }
  return { resp, n };
}
function padrao(it: Item, resp: Record<string, unknown>) {
  if (it.tipo === "sim_nao") return false;
  if (it.tipo === "multipla") return [];
  if (it.tipo === "texto") return null;
  if (it.tipo === "numero") return it.opcional ? null : (it.campo === "idade" ? resp.idade : 0);
  return it.opcoes![0].valor;
}
const comum = { idade: 38, nascimento: `${new Date().getUTCFullYear() - 39}-01-15`, sexo: "F", peso: 98, altura: 165 };
const personas: Persona[] = [
  { nome: "saudável", base: {}, v4: {} },
  { nome: "diabetes tipo 1", base: { dm1: true }, v4: { doencas: ["dm"], dm_tipo: "1" } },
  { nome: "diabetes tipo 2 com insulina", base: { comorbidades: ["dm2"], usa_insulina_ou_sulfonilureia: true, tem_medico_assistente_diabetes: true }, v4: { doencas: ["dm"], dm_tipo: "2", usa_remedios: true, remedios: ["insulina"], assist_dm: true } },
  { nome: "pancreatite", base: { pancreatite_previa: true }, v4: { doencas: ["pancreatite"] } },
  { nome: "vesícula", base: { colelitiase_sintomatica: true }, v4: { doencas: ["colelitiase"] } },
  { nome: "gastroparesia", base: { gastroparesia: true }, v4: { doencas: ["gastroparesia"] } },
  { nome: "cirrose", base: { hepatopatia_grave: true }, v4: { doencas: ["hepatopatia_grave"] } },
  { nome: "diálise", base: { comorbidades: ["drc"], drc_avancada: true }, v4: { doencas: ["drc"], dialise: true } },
  { nome: "bariátrica recente", base: { bariatrica_ha_meses: 6 }, v4: { doencas: ["bariatrica"], bari: 6 } },
  { nome: "gestante", base: { gestante: true }, v4: { gestacao: "gravida" } },
  { nome: "amamentando", base: { lactante: true }, v4: { gestacao: "amamentando" } },
  { nome: "carcinoma medular", base: { ca_medular_tireoide_ou_nem2: true }, v4: { cmt: true } },
  { nome: "alergia", base: { hipersensibilidade_glp1: true }, v4: { alergia: true } },
  { nome: "varfarina", base: { usa_med_janela_estreita: true }, v4: { usa_remedios: true, remedios: ["varfarina"] } },
  { nome: "anticoncepcional", base: { usa_anticoncepcional_oral: true }, v4: { usa_remedios: true, remedios: ["aco"] } },
  { nome: "psiquiátrico instável", base: { meds_ganho_peso: ["antidepressivo"], psiquiatrico_instavel: true }, v4: { usa_remedios: true, remedios: ["antidepressivo"], psiq: true } },
  { nome: "hipertensa e dislipidêmica", base: { comorbidades: ["has", "dislipidemia"] }, v4: { doencas: ["has", "dislipidemia"] } },
  { nome: "infarto prévio", base: { comorbidades: ["dcv"] }, v4: { doencas: ["dcv"] } },
  { nome: "PHQ positivo com ideação", base: { phq9: [3, 3, 2, 2, 2, 2, 2, 2, 1] }, v4: { phq9_1: 3, phq9_2: 3, phq9_3: 2, phq9_4: 2, phq9_5: 2, phq9_6: 2, phq9_7: 2, phq9_8: 2, phq9_9: 1 } },
  { nome: "SCOFF positivo", base: { scoff: [true, true, false, false, false] }, v4: { scoff_1: true, scoff_2: true } },
];

/** Respostas v3 equivalentes: tudo "não", com o que a persona marca por cima. */
function respostasV3(p: Persona) {
  const r: Record<string, unknown> = { idade: comum.idade, sexo: comum.sexo, peso_kg: comum.peso, altura_cm: comum.altura, gestante: false, lactante: false, planeja_gravidez: false,
    usa_anticoncepcional_oral: false, ca_medular_tireoide_ou_nem2: false, hipersensibilidade_glp1: false, comorbidades: [], dm1: false, usa_insulina_ou_sulfonilureia: false,
    retinopatia_diabetica: false, pancreatite_previa: false, colelitiase_sintomatica: false, gastroparesia: false, bariatrica_ha_meses: 0, drc_avancada: false, hepatopatia_grave: false,
    glp1: { uso: "atual" === "x" ? "atual" : "atual" }, meds_ganho_peso: [], usa_med_janela_estreita: false, psiquiatrico_instavel: false, transtorno_alimentar_ativo: false,
    phq9: [0, 0, undefined, undefined, undefined, undefined, undefined, undefined, 0], scoff: [false, false, false, false, false], auditc: [0], exames_recentes: "envio_agora" };
  (r.glp1 as Record<string, unknown>).uso = "atual"; // padrão das listas de escolha: primeira opção
  Object.assign(r, structuredClone(p.base));
  return r;
}

test("v4 leva às mesmas rotas, flags e cenários do motor que a v3 (20 personas)", () => {
  for (const p of personas) {
    const { resp } = percorrer(TRIAGEM_INICIAL, {}, { nascimento: comum.nascimento, sexo: comum.sexo, peso: comum.peso, altura: comum.altura, ...p.v4 });
    const r3 = respostasV3(p);
    // a v4 herda do percurso as respostas de caneta (primeira opção = "uso hoje"); a v3 equivalente usa o mesmo
    r3.glp1 = resp.glp1;
    const a4 = avaliarInicial(resp as unknown as Respostas), a3 = avaliarInicial(r3 as unknown as Respostas);
    assert.equal(a4.rota, a3.rota, `${p.nome}: rota ${a4.rota} ≠ ${a3.rota}`);
    assert.deepEqual(a4.flags.map((f) => f.codigo).sort(), a3.flags.map((f) => f.codigo).sort(), `${p.nome}: flags diferentes`);
    assert.deepEqual(a4.cenarios, a3.cenarios, `${p.nome}: cenários diferentes`);
  }
});

test("caso típico (mulher de 30 anos, sem doenças, sem remédio, sem caneta): no máximo 27 perguntas (v6: nome e nascimento no lugar da idade, maior peso e 3 de fechamento)", () => {
  const { n } = percorrer(TRIAGEM_INICIAL, {}, { nome: "Ana Teste", nascimento: "1996-06-15", sexo: "F", peso: 85, altura: 162, glp_uso: "nao" });
  const { n: n3 } = percorrer(TRIAGEM_INICIAL_V3, {}, { idade: 30, sexo: "F", peso: 85, altura: 162, glp_uso: "nao" });
  assert.ok(n <= 27, `v6 fez ${n} perguntas`);
  assert.ok(n < n3 - 15, `v4 (${n}) deveria ser bem menor que a v3 (${n3})`);
});

test("homem não recebe gestação; quem não tem diabetes não recebe insulina nem retinopatia", () => {
  const ids: string[] = [];
  const resp: Record<string, unknown> = {};
  let i = proximoItem(TRIAGEM_INICIAL, -1, resp);
  const respostas: Record<string, unknown> = { idade: 45, sexo: "M", peso: 100, altura: 180, glp_uso: "nao" };
  while (i >= 0) { const it = TRIAGEM_INICIAL.itens[i]; ids.push(it.id); registrarResposta(it, resp, it.id in respostas ? respostas[it.id] : padrao(it, resp)); i = proximoItem(TRIAGEM_INICIAL, i, resp); }
  for (const x of ["gestacao", "dm_tipo", "retino", "assist_dm", "remedios", "psiq", "bari", "dialise"]) assert.ok(!ids.includes(x), `não deveria perguntar ${x}`);
  assert.equal(resp.gestante, undefined); assert.equal(resp.dm1, false); assert.equal(resp.usa_insulina_ou_sulfonilureia, false);
});

test("o site que já mandou as doenças não repete a lista", () => {
  const pre = { comorbidades: ["has"], dm1: false, pancreatite_previa: false, colelitiase_sintomatica: false, gastroparesia: false, hepatopatia_grave: false, drc_avancada: false, bariatrica_ha_meses: 0 };
  const it = TRIAGEM_INICIAL.itens.find((x) => x.id === "doencas")!;
  const i0 = TRIAGEM_INICIAL.itens.indexOf(it);
  const resp = { idade: 40, sexo: "M", peso_kg: 90, altura_cm: 175, ca_medular_tireoide_ou_nem2: false, hipersensibilidade_glp1: false, ...pre };
  assert.notEqual(proximoItem(TRIAGEM_INICIAL, i0 - 1, resp), i0);
});

test("toda lista múltipla tem a linha 0 e todo título de botão/lista cabe no WhatsApp", () => {
  for (const q of [TRIAGEM_INICIAL, COMPLEMENTO_PERFIL]) for (const it of q.itens) {
    if (it.tipo === "multipla") assert.ok(it.nenhuma, `${q.id}.${it.id} sem "0 · nenhuma"`);
    if (it.tipo === "escolha" && (it.opcoes?.length ?? 0) <= 10) for (const o of it.opcoes!) assert.ok(o.titulo.length <= 24, `${q.id}.${it.id}: "${o.titulo}" passa de 24`);
  }
});

test("complemento junta comorbidades sem apagar as da triagem", () => {
  const resp: Record<string, unknown> = { comorbidades: ["has", "dm2"] };
  const it = COMPLEMENTO_PERFIL.itens.find((x) => x.id === "comorb_extra")!;
  registrarResposta(it, resp, ["drge"]);
  assert.deepEqual((resp.comorbidades as string[]).sort(), ["dm2", "drge", "has"]);
  setCampo(resp, "x", 1);
});

import { itensFaltantes } from "../supabase/functions/_shared/questionarios.ts";
import { mapearSite } from "../supabase/functions/_shared/mapa-site.ts";
test("site que já mandou remédios psiquiátricos ainda recebe a pergunta de estabilidade; diabetes 2 recebe retinopatia", () => {
  const r = { idade: 40, sexo: "M", peso_kg: 100, altura_cm: 175, ca_medular_tireoide_ou_nem2: false, hipersensibilidade_glp1: false,
    comorbidades: ["dm2"], dm1: false, pancreatite_previa: false, colelitiase_sintomatica: false, gastroparesia: false, hepatopatia_grave: false, drc_avancada: false, bariatrica_ha_meses: 0,
    usa_insulina_ou_sulfonilureia: false, usa_med_janela_estreita: false, meds_ganho_peso: ["antidepressivo"] };
  const faltam = itensFaltantes(TRIAGEM_INICIAL, r).map((i) => i.id);
  assert.ok(faltam.includes("psiq") && faltam.includes("retino"), faltam.join(","));
  assert.ok(!faltam.includes("doencas") && !faltam.includes("usa_remedios"), faltam.join(","));
});
test("site com o mínimo (Bolt): pede o que falta sem repetir peso e altura", () => {
  const { respostas } = mapearSite({ idade: "42", sexo: "Feminino", peso: "98,5", altura: "1,65", comorbidades: "has" });
  const faltam = itensFaltantes(TRIAGEM_INICIAL, respostas).map((i) => i.id);
  assert.ok(!faltam.includes("peso") && !faltam.includes("altura") && !faltam.includes("idade"));
  assert.ok(faltam.includes("doencas") && faltam.includes("gestacao") && faltam.includes("cmt"));
});
