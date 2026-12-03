import { QUESTIONARIOS } from "../supabase/functions/_shared/questionarios.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { avaliarInicial, avaliarRetorno, triarTexto, imc, type Respostas } from "../supabase/functions/_shared/engine.ts";
import { POLITICA_HOMIE } from "../supabase/functions/_shared/politica.ts";
import { TRIAGEM_INICIAL, interpretar, proximoItem, setCampo } from "../supabase/functions/_shared/questionarios.ts";

const base: Respostas = {
  idade: 42, sexo: "F", peso_kg: 98, altura_cm: 165, phq9: [0, 0, 1, 1, 1, 0, 0, 0, 0],
  scoff: [false, false, false, false, false], auditc: [1, 0, 0], comorbidades: [],
};

test("IMC e elegibilidade ≥ 30 → revisão assíncrona", () => {
  const r = avaliarInicial(base);
  assert.equal(r.imc, imc(98, 165));
  assert.equal(r.rota, "revisao_assincrona");
  assert.equal(r.nos.N1, "elegivel_imc30");
  assert.ok(r.sugestao_para_medico?.aviso.includes("CFM 2.454"));
  assert.ok(r.plano_multidisciplinar.some((p) => p.dominio === "nutricional"));
});

test("IMC 28 sem comorbidade → faixa flexibilizada: vídeo, desvio registrado e salvaguardas bloqueantes", () => {
  const r = avaliarInicial({ ...base, peso_kg: 76 });
  assert.equal(r.nos.N1, "elegivel_flex_imc27_sem_comorbidade");
  assert.equal(r.rota, "consulta_sincrona");
  const d = r.desvios.find((x) => x.codigo === "FLEX_IMC27_SEM_COMORB")!;
  assert.match(d.padrao_ouro, /R4/);
  assert.equal(d.politica_versao, POLITICA_HOMIE.versao);
  for (const sg of ["video_primeira_consulta", "tcle_fora_da_bula", "justificativa_medica", "exames_antes_da_receita"]) assert.ok(r.salvaguardas_bloqueantes.includes(sg as never), sg);
  assert.ok(!r.desvios.some((x) => x.codigo === "FLEX_EXAMES_POSTERGADOS"));
  assert.match(r.sugestao_para_medico!.racional, /2\.4 mg/);
});

test("Regra de flexibilização desligada → volta ao padrão ouro (não elegível)", () => {
  const p = { ...POLITICA_HOMIE, regras: { ...POLITICA_HOMIE.regras, imc27_sem_comorbidade: false } };
  const r = avaliarInicial({ ...base, peso_kg: 76 }, p);
  assert.equal(r.rota, "nao_elegivel");
  assert.equal(r.desvios.length, 0);
});

test("Flexibilização nunca passa por cima de contraindicação nem vale para IMC < 27", () => {
  assert.equal(avaliarInicial({ ...base, peso_kg: 76, gestante: true }).rota, "bloqueado");
  assert.equal(avaliarInicial({ ...base, peso_kg: 70 }).rota, "nao_elegivel");
});

test("IMC ≥ 30 sem comorbidade e sem exames → desvios de avaliação remota e exames postergados, sem bloqueio de receita", () => {
  const r = avaliarInicial(base);
  assert.deepEqual(r.desvios.map((d) => d.codigo), ["FLEX_AVALIACAO_REMOTA", "FLEX_EXAMES_POSTERGADOS"]);
  assert.equal(r.salvaguardas_bloqueantes.length, 0);
  assert.equal(r.nos.N7, "desvios:FLEX_AVALIACAO_REMOTA+FLEX_EXAMES_POSTERGADOS");
});

test("Com comorbidade: exames antes da receita; critério de risco gera desvio de vídeo no lugar do presencial", () => {
  const r = avaliarInicial({ ...base, comorbidades: ["has"] });
  assert.ok(r.salvaguardas_bloqueantes.includes("exames_antes_da_receita"));
  const r2 = avaliarInicial({ ...base, pancreatite_previa: true });
  assert.ok(r2.desvios.some((d) => d.codigo === "FLEX_SINCRONA_NO_LUGAR_PRESENCIAL"));
  const r3 = avaliarInicial({ ...base, idade: 64, sarcf: [0, 0, 1, 0, 0] });
  assert.ok(r3.desvios.some((d) => d.codigo === "FLEX_SARCOPENIA_REMOTA"));
});

test("Retorno na faixa flexibilizada sem 5% em 12 semanas → suspender, não subir", () => {
  const r = avaliarRetorno({ peso_inicial_kg: 85, peso_atual_kg: 82, semanas_tratamento: 16, semanas_na_dose_eficaz: 12,
    doses_previstas: 16, doses_aplicadas: 16, eventos: [], dias_desde_ultima_presencial: 20, faixa_flexibilizada: true });
  assert.ok(r.acoes.some((a) => a.codigo === "FLEX_SEM_RESPOSTA_SUSPENDER"));
  assert.ok(!r.acoes.some((a) => a.codigo === "RESPOSTA_INSUFICIENTE"));
});

test("Presencial: híbrido só cobra de quem exige; modo CFM cobra de todos; Lei 14.510 não cobra", () => {
  const d = { peso_inicial_kg: 100, peso_atual_kg: 90, semanas_tratamento: 30, semanas_na_dose_eficaz: 10, doses_previstas: 30, doses_aplicadas: 30, eventos: [] as string[], dias_desde_ultima_presencial: 190 };
  assert.ok(!avaliarRetorno(d).acoes.some((a) => a.codigo.startsWith("PRESENCIAL")));
  assert.ok(avaliarRetorno({ ...d, exige_presencial_periodica: true }).acoes.some((a) => a.codigo === "PRESENCIAL_180D"));
  assert.ok(avaliarRetorno({ ...d, dias_desde_ultima_presencial: 160, exige_presencial_periodica: true }).acoes.some((a) => a.codigo === "PRESENCIAL_150D"));
  const cfm = { ...POLITICA_HOMIE, presencial: { ...POLITICA_HOMIE.presencial, modo: "cfm_180d" as const } };
  assert.ok(avaliarRetorno(d, cfm).acoes.some((a) => a.codigo === "PRESENCIAL_180D"));
  assert.ok(avaliarRetorno({ ...d, dias_desde_ultima_presencial: null }, cfm).acoes.some((a) => a.codigo === "PRESENCIAL_NUNCA"));
  const lei = { ...POLITICA_HOMIE, presencial: { ...POLITICA_HOMIE.presencial, modo: "lei_14510" as const } };
  assert.ok(!avaliarRetorno({ ...d, exige_presencial_periodica: true }, lei).acoes.some((a) => a.codigo.startsWith("PRESENCIAL")));
});

test("IMC 28 com pré-diabetes → elegível, tirzepatida sugerida, cita ABESO R17", () => {
  const r = avaliarInicial({ ...base, peso_kg: 76, comorbidades: ["pre_diabetes"] });
  assert.equal(r.rota, "revisao_assincrona");
  assert.ok(r.sugestao_para_medico!.farmacos_primeira_escolha.includes("tirzepatida"));
  assert.match(r.sugestao_para_medico!.racional, /R17/);
});

test("IMC 26 com RCE > 0,5 e HAS → não elegível na telemedicina, flag ABESO R5", () => {
  const r = avaliarInicial({ ...base, peso_kg: 71, cintura_cm: 95, comorbidades: ["has"] });
  assert.equal(r.rota, "nao_elegivel");
  assert.ok(r.flags.some((f) => f.codigo === "ABESO_R5_FORA_TELEMED"));
});

test("Gestação bloqueia", () => {
  assert.equal(avaliarInicial({ ...base, gestante: true }).rota, "bloqueado");
});

test("PHQ-9 item 9 > 0 → urgência, mesmo com bloqueio", () => {
  const r = avaliarInicial({ ...base, gestante: true, phq9: [0, 0, 0, 0, 0, 0, 0, 0, 1] });
  assert.equal(r.rota, "urgencia");
  assert.equal(r.prioridade, "urgente");
});

test("Pancreatite prévia → consulta síncrona", () => {
  assert.equal(avaliarInicial({ ...base, pancreatite_previa: true }).rota, "consulta_sincrona");
});

test("SCOFF ≥ 2 → consulta síncrona e plano mental", () => {
  const r = avaliarInicial({ ...base, scoff: [true, true, false, false, false] });
  assert.equal(r.rota, "consulta_sincrona");
  assert.ok(r.plano_multidisciplinar.some((p) => p.dominio === "mental" && /psicol/.test(p.acao)));
});

test("≥ 60 anos com SARC-F ≥ 4 → consulta síncrona (ABESO R28)", () => {
  const r = avaliarInicial({ ...base, idade: 66, sarcf: [1, 1, 1, 1, 0] });
  assert.equal(r.rota, "consulta_sincrona");
  assert.ok(r.flags.some((f) => f.referencias.includes("ABESO R28")));
});

test("DCV → semaglutida primeira escolha", () => {
  const r = avaliarInicial({ ...base, comorbidades: ["dcv"] });
  assert.equal(r.sugestao_para_medico!.farmacos_primeira_escolha[0], "semaglutida 2,4 mg");
});

test("Retorno: resposta insuficiente; presencial só quando indicado pelo médico", () => {
  const r = avaliarRetorno({ peso_inicial_kg: 100, peso_atual_kg: 97, semanas_tratamento: 20, semanas_na_dose_eficaz: 12,
    doses_previstas: 20, doses_aplicadas: 19, eventos: [], dias_desde_ultima_presencial: 400 });
  assert.ok(r.acoes.some((a) => a.codigo === "RESPOSTA_INSUFICIENTE"));
  assert.ok(!r.acoes.some((a) => a.codigo.startsWith("PRESENCIAL")));
  const r2 = avaliarRetorno({ peso_inicial_kg: 100, peso_atual_kg: 90, semanas_tratamento: 20, semanas_na_dose_eficaz: 4, doses_previstas: 20, doses_aplicadas: 20, eventos: [], dias_desde_ultima_presencial: null, presencial_indicada_pelo_medico: true });
  assert.ok(r2.acoes.some((a) => a.codigo === "PRESENCIAL_INDICADA"));
  assert.equal(r.rota, "revisao_assincrona");
});

test("Retorno: dor abdominal intensa → urgência + VigiMed", () => {
  const r = avaliarRetorno({ peso_inicial_kg: 100, peso_atual_kg: 95, semanas_tratamento: 6, semanas_na_dose_eficaz: 0,
    doses_previstas: 6, doses_aplicadas: 6, eventos: ["dor_abdominal_intensa"], dias_desde_ultima_presencial: 30 });
  assert.equal(r.rota, "urgencia");
  assert.equal(r.notificar_vigimed, true);
});

test("Triagem de texto livre detecta alertas", () => {
  assert.ok(triarTexto("estou com uma dor muito forte na barriga desde ontem").codigos.includes("dor_abdominal_intensa"));
  assert.ok(triarTexto("acho que estou grávida").alerta);
  assert.ok(triarTexto("às vezes penso em me matar").codigos.includes("ideacao_suicida"));
  assert.equal(triarTexto("qual o horário da farmácia?").alerta, false);
});

test("Questionário: interpretação e condições", () => {
  const altura = TRIAGEM_INICIAL.itens.find((i) => i.id === "altura")!;
  assert.equal(interpretar(altura, "1,72"), 172);
  const peso = TRIAGEM_INICIAL.itens.find((i) => i.id === "peso")!;
  assert.equal(interpretar(peso, "uns 98 kg"), 98);
  const resp: Record<string, unknown> = {};
  setCampo(resp, "sexo", "M"); setCampo(resp, "idade", 40);
  setCampo(resp, "peso_kg", 90); setCampo(resp, "altura_cm", 175);
  const iAlt = TRIAGEM_INICIAL.itens.findIndex((i) => i.id === "altura");
  const prox = TRIAGEM_INICIAL.itens[proximoItem(TRIAGEM_INICIAL, iAlt, resp)];
  assert.equal(prox.id, "peso_max_m"); // maior peso na versão masculina
  setCampo(resp, "peso_max_vida_kg", 100); setCampo(resp, "cintura_cm", null);
  assert.equal(TRIAGEM_INICIAL.itens[proximoItem(TRIAGEM_INICIAL, iAlt, resp)].id, "cmt"); // pula gestação para homem
  setCampo(resp, "phq9.8", 1);
  assert.deepEqual((resp.phq9 as number[])[8], 1);
});

test("Nenhum item do questionário pergunta preferência de fármaco", () => {
  assert.ok(!TRIAGEM_INICIAL.itens.some((i) => /prefer/i.test(i.texto)));
});

import { mapearSite } from "../supabase/functions/_shared/mapa-site.ts";
import { itensFaltantes } from "../supabase/functions/_shared/questionarios.ts";

test("Site: mapeia respostas, isola preferência de fármaco e lista o que falta", () => {
  const { respostas, bloqueados } = mapearSite({ idade: "42", sexo: "Feminino", peso: "98,5", altura: "1,65", comorbidades: "has,pre_diabetes", preferencia_medicamento: "Mounjaro" });
  assert.equal(respostas.altura_cm, 165);
  assert.equal(respostas.peso_kg, 98.5);
  assert.deepEqual(respostas.comorbidades, ["has", "pre_diabetes"]);
  assert.ok(!("preferencia_medicamento" in respostas));
  assert.equal(bloqueados.preferencia_medicamento, "Mounjaro");
  const faltam = itensFaltantes(TRIAGEM_INICIAL, respostas).map((i) => i.id);
  assert.ok(faltam.includes("gestacao") && faltam.includes("phq9_9"));
  assert.ok(!faltam.includes("peso") && !faltam.includes("altura"));
});

import { avaliarRetorno as ret } from "../supabase/functions/_shared/engine.ts";
import { SEGUIMENTO_SEMANAL, condicaoOk } from "../supabase/functions/_shared/questionarios.ts";
const baseR = { peso_inicial_kg: 100, peso_atual_kg: 95, semanas_tratamento: 10, semanas_na_dose_eficaz: 0, doses_previstas: 10, doses_aplicadas: 10, eventos: [] as string[], dias_desde_ultima_presencial: null };

test("Seguimento: reganho ≥ 2% desde o nadir gera revisão de prioridade alta", () => {
  const r = ret({ ...baseR, reganho_pct_nadir: 2.4 });
  assert.ok(r.acoes.some((a) => a.codigo === "REGANHO" && a.prioridade === "alta"));
  assert.equal(r.rota, "revisao_assincrona");
  assert.ok(!ret({ ...baseR, reganho_pct_nadir: 1.2 }).acoes.some((a) => a.codigo === "REGANHO"));
});

test("Seguimento: perda rápida sustentada gera alerta", () => {
  assert.ok(ret({ ...baseR, perda_semanal_pct_ultimas_4s: 1.8 }).acoes.some((a) => a.codigo === "PERDA_RAPIDA"));
  assert.ok(!ret({ ...baseR, perda_semanal_pct_ultimas_4s: 1.0 }).acoes.some((a) => a.codigo === "PERDA_RAPIDA"));
});

test("Seguimento: náusea persistente orienta não subir o degrau; intensa pede consulta", () => {
  const p = ret({ ...baseR, eventos: ["nausea_leve"], semanas_com_sintoma_gi: 2, intensidade_sintomas: 2 });
  assert.ok(p.acoes.some((a) => a.codigo === "SINTOMA_PERSISTENTE" && /não subir/.test(a.descricao)));
  const i = ret({ ...baseR, eventos: ["nausea_leve"], semanas_com_sintoma_gi: 1, intensidade_sintomas: 3 });
  assert.equal(i.rota, "consulta_sincrona");
  const leve = ret({ ...baseR, eventos: ["nausea_leve"], semanas_com_sintoma_gi: 1, intensidade_sintomas: 1 });
  assert.ok(!leve.acoes.some((a) => ["SINTOMA_PERSISTENTE", "EA_INTENSIDADE_ALTA"].includes(a.codigo)));
});

test("Check-in: pergunta de intensidade só aparece se houve sintoma", () => {
  const it = SEGUIMENTO_SEMANAL.itens.find((i) => i.id === "intensidade")!;
  assert.equal(condicaoOk(it, { eventos: [] }), false);
  assert.equal(condicaoOk(it, { eventos: ["nausea_leve"] }), true);
  assert.ok(it.opcoes!.every((o) => o.titulo.length <= 20)); // limite de botão do WhatsApp
});

import { avaliarSeguimento, type DadosSeguimento } from "../supabase/functions/_shared/seguimento.ts";
const S: DadosSeguimento = { farmaco: "tirzepatida", dose_atual_mg: 5, semanas_no_degrau: 4, semanas_tratamento: 8, semanas_na_dose_eficaz: 4, doses_ultimas_4s: 4, semanas_sem_aplicar: 0,
  perda_total_pct: 4, ritmo_pct_semana: 0.6, reganho_pct_nadir: 0, sintomas_14d: [], semanas_sintoma_gi_21d: 0, humor: 7, etapa: "em_tratamento", imc_inicial: 34, cenarios: [], receita_vence_em_dias: 60 };

test("Seguimento: tolera bem e completou 4 semanas no degrau → subir", () => {
  const p = avaliarSeguimento(S);
  assert.equal(p.conduta, "subir_degrau"); assert.equal(p.dose_sugerida_mg, 7.5);
});
test("Seguimento: menos de 4 semanas no degrau → manter", () => {
  assert.equal(avaliarSeguimento({ ...S, semanas_no_degrau: 2 }).conduta, "manter_degrau");
});
test("Seguimento: sintoma GI persistente → manter e adiar; intenso → reduzir", () => {
  assert.equal(avaliarSeguimento({ ...S, semanas_sintoma_gi_21d: 3, sintomas_14d: [{ codigo: "nausea_leve", intensidade: 2, gravidade: "leve" }] }).conduta, "manter_degrau");
  const r = avaliarSeguimento({ ...S, sintomas_14d: [{ codigo: "nausea_leve", intensidade: 3, gravidade: "leve" }] });
  assert.equal(r.conduta, "reduzir_degrau"); assert.equal(r.dose_sugerida_mg, 2.5); assert.equal(r.prioridade, "alta");
});
test("Seguimento: sinal de alerta tem precedência sobre tudo", () => {
  const r = avaliarSeguimento({ ...S, sintomas_14d: [{ codigo: "dor_abdominal_intensa", gravidade: "sinal_alerta" }], reganho_pct_nadir: 5 });
  assert.equal(r.conduta, "suspender_e_avaliar"); assert.equal(r.prioridade, "urgente");
});
test("Seguimento: perda rápida → não subir", () => {
  assert.equal(avaliarSeguimento({ ...S, ritmo_pct_semana: 1.8 }).conduta, "manter_degrau");
});
test("Seguimento: resposta insuficiente na dose máxima de semaglutida → trocar para tirzepatida", () => {
  const r = avaliarSeguimento({ ...S, farmaco: "semaglutida_2_4", dose_atual_mg: 2.4, semanas_na_dose_eficaz: 12, semanas_tratamento: 28, perda_total_pct: 3 });
  assert.equal(r.conduta, "trocar_molecula");
  assert.ok(r.achados.some((a) => a.codigo === "RESPOSTA_INSUFICIENTE"));
});
test("Seguimento: reganho na manutenção com dose reduzida → regra de resgate", () => {
  const r = avaliarSeguimento({ ...S, etapa: "manutencao", dose_atual_mg: 10, reganho_pct_nadir: 3.5, perda_total_pct: 14, semanas_tratamento: 40, semanas_na_dose_eficaz: 30 });
  assert.equal(r.conduta, "resgate_dose_eficaz"); assert.equal(r.dose_sugerida_mg, 12.5);
});
test("Seguimento: reganho com adesão baixa → investigar adesão antes de mexer na dose", () => {
  assert.equal(avaliarSeguimento({ ...S, reganho_pct_nadir: 3, doses_ultimas_4s: 2 }).conduta, "investigar_adesao");
});
test("Seguimento: 2 semanas sem aplicar → reiniciar em degrau menor", () => {
  const r = avaliarSeguimento({ ...S, dose_atual_mg: 10, semanas_sem_aplicar: 3, doses_ultimas_4s: 1 });
  assert.equal(r.conduta, "reiniciar_titulacao"); assert.equal(r.dose_sugerida_mg, 7.5);
});
test("Seguimento: perda ≥ 10% com 24+ semanas → discutir manutenção", () => {
  assert.equal(avaliarSeguimento({ ...S, dose_atual_mg: 15, perda_total_pct: 12, semanas_tratamento: 26, semanas_na_dose_eficaz: 20 }).conduta, "discutir_manutencao");
});

import { buscarFAQ, preencher, paraCanal } from "../supabase/functions/_shared/faq.ts";
import { readFileSync } from "node:fs";
const BASE = JSON.parse(readFileSync(new URL("../conteudo/respostas.json", import.meta.url), "utf8")).filter((r: { tipo: string }) => r.tipo === "faq");
test("FAQ: encontra a resposta certa pelas palavras do paciente, conforme a origem", () => {
  const DIRETO = paraCanal(BASE, "direto"), BOLT = paraCanal(BASE, "bolt");
  const casos: [string, string | null, string | null][] = [   // [texto, paciente direto, paciente da Bolt]
    ["estou muito enjoada desde ontem", "sint_nausea", "sint_nausea"], ["Esqueci de aplicar na segunda!", "med_esqueci", "med_esqueci"],
    ["quanto custa o plano?", "pag_preco", "bolt_plano"], ["qual o prazo de entrega?", "ent_entrega_direto", "bolt_entrega"],
    ["meu intestino preso não melhora", "sint_constipacao", "sint_constipacao"], ["dá pra pagar no pix?", "pag_formas", "bolt_plano"],
    ["onde compro o remédio?", "ent_onde_comprar", "ent_onde_comprar"],
    ["posso tomar cerveja no fim de semana", "med_alcool", "med_alcool"], ["oi, bom dia", null, null],
  ];
  for (const [t, d, b] of casos) {
    assert.equal(buscarFAQ(t, DIRETO)?.id ?? null, d, "direto: " + t);
    assert.equal(buscarFAQ(t, BOLT)?.id ?? null, b, "bolt: " + t);
  }
});
test("FAQ: paciente de parceiro não recebe política comercial da clínica e vice-versa", () => {
  assert.ok(!paraCanal(BASE, "bolt").some((r: { escopo: string }) => r.escopo === "direto"));
  assert.ok(!paraCanal(BASE, "direto").some((r: { escopo: string }) => r.escopo === "bolt"));
  // nenhum texto indica farmácia específica nem traz preço de parceiro (Res. CFM 2.299/2021; CEM art. 68)
  const todos = JSON.parse(readFileSync(new URL("../conteudo/respostas.json", import.meta.url), "utf8"));
  for (const r of todos) assert.ok(!/farmácia parceira|R\$ ?298|boltsaude/i.test(r.texto + r.observacao), r.id);
});
test("FAQ: todas têm texto, categoria e palavras-chave; modelos preenchem variáveis", () => {
  for (const r of BASE) { assert.ok(r.texto.length > 30 && r.categoria && r.palavras_chave.length, r.id); }
  assert.equal(preencher("Olá, {nome}! Dose {dose}.", { nome: "Ana", dose: "5 mg" }), "Olá, Ana! Dose 5 mg.");
  assert.equal(preencher("Data {data}", {}), "Data {data}");
});

import { historicoDaTriagem, avaliarExame } from "../supabase/functions/_shared/prontuario.ts";
test("Prontuário: triagem vira histórico estruturado com CID", () => {
  const h = historicoDaTriagem({ peso_kg: 98, altura_cm: 165, comorbidades: ["dm2", "has"], ca_medular_tireoide_ou_nem2: false, usa_insulina_ou_sulfonilureia: true, bariatrica_ha_meses: 0, pancreatite_previa: true, auditc: [2, 1, 1], estilo: { atividade_min_semana: 60, resistido_vezes_semana: 0 } });
  const d = (t: string) => h.filter((x) => x.tipo === t).map((x) => x.codigo ?? x.descricao);
  assert.deepEqual(d("problema"), ["E11", "I10", "E66.9", "K85.9"]);
  assert.ok(h.some((x) => x.tipo === "medicamento" && /hipoglicemia/.test(x.descricao)));
  assert.ok(!h.some((x) => x.tipo === "cirurgia"));       // bariátrica 0 meses não entra
  assert.ok(h.some((x) => x.tipo === "habito" && /AUDIT-C 4 \(uso de risco\)/.test(x.descricao)));
});
test("Prontuário: alertas de exame que mudam conduta", () => {
  assert.match(avaliarExame("lipase", 250).alerta!, /pancreatite/);
  assert.match(avaliarExame("hba1c", 6.8).alerta!, /diabetes/);
  assert.equal(avaliarExame("tfg", 75).fora_faixa, false);
  assert.match(avaliarExame("beta_hcg", 120).alerta!, /gravidez/);
  assert.equal(avaliarExame(null, 3).alerta, null);
});

import { validarCPF, normalizarNascimento, normalizarCEP, faltantes, montarItem, apresentacaoPara, pacote, validarSNCR, POLITICA_PADRAO } from "../supabase/functions/_shared/receita.ts";
test("Receita: validação de CPF, nascimento, CEP e SNCR", () => {
  assert.equal(validarCPF("529.982.247-25"), "529.982.247-25");
  assert.equal(validarCPF("52998224725"), "529.982.247-25");
  assert.equal(validarCPF("111.111.111-11"), null);
  assert.equal(validarCPF("529.982.247-24"), null);
  assert.equal(normalizarNascimento("19/12/1990", new Date("2026-11-17")), "1990-12-19");
  assert.equal(normalizarNascimento("31/02/1990"), null);
  assert.equal(normalizarNascimento("01/01/2015", new Date("2026-11-17")), null); // menor de 18
  assert.equal(normalizarCEP("05411000"), "05411-000");
  assert.ok(validarSNCR("2611.7-35.017374001") && !validarSNCR("2611735017374001"));
});
test("Receita: pendências para emitir", () => {
  const f = faltantes({ nome: "Ana", cpf: null, sexo: "F" }).map((x) => x.campo);
  assert.deepEqual(f, ["nome", "cpf", "data_nascimento", "endereco"]);
  assert.equal(faltantes({ nome: "Ana Souza", cpf: "52998224725", data_nascimento: "1990-01-01", sexo: "F", cep: "05411-000", logradouro: "Rua A", numero: "1", bairro: "B", cidade: "São Paulo", uf: "SP", tabagismo: "nunca" }).length, 0);
});
test("Receita: bloqueia caneta que não aplica a dose (caso Ozivy 1 mg com 0,25 mg)", () => {
  const it = montarItem("sema_dm2_1", 0.25, 4, { ...POLITICA_PADRAO, permitir_fora_bula: true });
  assert.ok(it.bloqueios.some((b) => /não aplica 0,25 mg/.test(b)));
  assert.ok(it.bloqueios.some((b) => /0,25 mg\/0,5 mg/.test(b)));      // sugere a caneta certa
  assert.ok(montarItem("sema_dm2_0_25_0_5", 0.25, 4).bloqueios.some((b) => /fora da bula/.test(b))); // política padrão: só bula de obesidade
});
test("Receita: posologia e quantidade por degrau", () => {
  const w = montarItem("wegovy_2_4", 2.4, 12);
  assert.equal(w.bloqueios.length, 0); assert.equal(w.quantidade, 3);
  assert.match(w.posologia, /2,4 mg .* 1 vez por semana.* 12 semanas/);
  assert.equal(montarItem("mounjaro_5", 5, 4).quantidade, 1);
  assert.equal(montarItem("liraglutida_3", 3, 4).quantidade, 5);   // 28 × 3 mg / 18 mg
  assert.ok(montarItem("wegovy_1", 1, 16).bloqueios.some((b) => /90 dias/.test(b)));
  assert.equal(apresentacaoPara("semaglutida_2_4", 1.7)?.id, "wegovy_1_7");
  const pk = pacote({ nome: "Ana Souza", cpf: "529.982.247-25", wa_id: "5511999990000", sexo: "F" }, w, "memed");
  assert.equal(pk[0].valor, "Ana Souza"); assert.ok(pk.some((x) => x.rotulo === "Obrigatórios: logradouro")); assert.ok(pk.some((x) => x.rotulo === "Assinatura digital" && /LIGADA/.test(x.valor)));
});

test("Receita: pacote da plataforma do CFM com campos livres", () => {
  const it = montarItem("wegovy_2_4", 2.4, 4);
  const pk = pacote({ nome: "Ana Souza", cpf: "529.982.247-25", wa_id: "5511999990000", sexo: "F" }, it, "cfm");
  const v = (r: string) => pk.find((x) => x.rotulo === r)?.valor;
  assert.equal(v("Forma farmacêutica"), "Solução injetável (caneta preenchida)");
  assert.equal(v("Dosagem/Concentração"), "2,4 mg/dose 3,2 mg/mL");
  assert.equal(v("Quantidade"), "1 caneta");
  assert.equal(montarItem("mounjaro_7_5", 7.5, 8).apresentacao.concentracao, "7,5 mg/dose");
});

test("Quiz real da Bolt (18/11/2026, anonimizado): texto livre sobre pâncreas vai para revisão e IMC 29,5 sem comorbidade cai na faixa flexibilizada (vídeo)", async () => {
  const { mapearSite } = await import("../supabase/functions/_shared/mapa-site.ts");
  const m = mapearSite({ offer: "semaglutida-nacional", purchase_status: "approved", q_age_range: "age_18_74", q_height_cm: "182", q_weight_kg: "97,8",
    q_biological_sex: "male", q_diagnosed_conditions: '["none"]', q_digestive_history: '["none"]', q_glp1_history: "never", q_diabetes_medication: "no",
    q_digestive_details: "pancrea solto", q_br_alertas: "Nenhum", q_glp1_allergy: "no", q_medication_list: "Magnésio" });
  assert.deepEqual(Object.keys(m.bloqueados), ["offer"]);
  assert.equal(m.comerciais.purchase_status, "approved");
  assert.equal(m.respostas.peso_kg, 97.8);
  assert.equal(m.respostas.altura_cm, 182);
  assert.deepEqual(m.respostas.comorbidades, []);
  assert.equal(m.revisar.length, 1);
  assert.ok(m.revisar[0].grave);
  assert.equal(m.respostas.pancreatite_previa, undefined);
  const r = avaliarInicial({ ...m.respostas, idade: 40 } as never);
  assert.equal(r.nos.N1, "elegivel_flex_imc27_sem_comorbidade");
  assert.equal(r.rota, "consulta_sincrona");
});

test("Receita na faixa flexibilizada: pendências verificadas nos dados e teto de dose", async () => {
  const { pendenciasReceita, checarDoseFlex } = await import("../supabase/functions/_shared/politica.ts");
  const bloq = ["video_primeira_consulta", "tcle_fora_da_bula", "justificativa_medica", "exames_antes_da_receita"] as const;
  const base = { bloqueantes: [...bloq], cumpridas: [], tcle_fora_da_bula_aceito: false, tem_exames: false, teve_video: false };
  assert.equal(pendenciasReceita(base).length, 4);
  assert.deepEqual(pendenciasReceita({ ...base, tcle_fora_da_bula_aceito: true, tem_exames: true, teve_video: true }), ["justificativa_medica"]);
  assert.deepEqual(pendenciasReceita({ ...base, tcle_fora_da_bula_aceito: true, tem_exames: true, teve_video: true, cumpridas: ["justificativa_medica"] }), []);
  assert.ok(checarDoseFlex("semaglutida_2_4", 7.2, true));
  assert.equal(checarDoseFlex("semaglutida_2_4", 2.4, true), null);
  assert.equal(checarDoseFlex("semaglutida_2_4", 7.2, false), null);
});

import { respondido } from "../supabase/functions/_shared/questionarios.ts";
import { escorePHQ9 } from "../supabase/functions/_shared/engine.ts";

test("Árvore v2: peso máximo sem 'gestação' para homem (agora no complemento do perfil)", () => {
  const resp: Record<string, unknown> = { sexo: "M", idade: 40 };
  const Q = QUESTIONARIOS.complemento_perfil;
  const iCint = Q.itens.findIndex((i) => i.id === "cintura");
  const prox = Q.itens[proximoItem(Q, iCint, resp)];
  assert.equal(prox.id, "peso_max_m");
  assert.ok(!/gesta/i.test(prox.texto));
});

test("Humor em dois tempos: PHQ-2 negativo pula itens 3–8, item 9 sempre", () => {
  const resp: Record<string, unknown> = {};
  setCampo(resp, "phq9.0", 1); setCampo(resp, "phq9.1", 1);
  const i3 = TRIAGEM_INICIAL.itens.find((i) => i.id === "phq9_3")!;
  const i9 = TRIAGEM_INICIAL.itens.find((i) => i.id === "phq9_9")!;
  assert.equal(condicaoOk(i9, resp), true);
  assert.equal(condicaoOk(i3, resp), false);
  setCampo(resp, "phq9.8", 0);
  const ida = JSON.parse(JSON.stringify(resp)); // ida e volta pelo banco: buracos viram null
  assert.equal(respondido(i3, ida), false);
  assert.deepEqual(escorePHQ9(ida.phq9 as number[]), { total: 2, ideacao: false, faixa: "phq2_negativo" });
  setCampo(ida, "phq9.1", 2);
  assert.equal(condicaoOk(i3, ida), true);
  assert.equal(escorePHQ9([0, 0, null as unknown as number, null as unknown as number, null as unknown as number, null as unknown as number, null as unknown as number, null as unknown as number, 1]).ideacao, true);
});

test("Refluxo e hipotireoidismo não qualificam IMC 27–29,9", () => {
  const r = avaliarInicial({ ...base, peso_kg: 79, altura_cm: 170, comorbidades: ["drge", "hipotireoidismo"] } as never);
  assert.notEqual(r.nos.N1, "elegivel_imc27_comorbidade");
  const r2 = avaliarInicial({ ...base, peso_kg: 79, altura_cm: 170, comorbidades: ["hipogonadismo"] } as never);
  assert.equal(r2.nos.N1, "elegivel_imc27_comorbidade");
});

test("Elegibilidade pelo IMC antes do GLP-1 em uso", () => {
  const r = avaliarInicial({ ...base, peso_kg: 80, altura_cm: 170, comorbidades: [], usa_outro_glp1_prescrito: true, peso_antes_glp1_kg: 95 } as never);
  assert.equal(r.nos.N1, "elegivel_imc30");
  assert.ok(r.flags.some((f) => f.codigo === "IMC_ANTES_GLP1"));
});

import { calcularNiveis, atende, ACOES, SO_MEDICO } from "../supabase/functions/_shared/acesso.ts";

test("Acesso: ajuste individual vence o perfil; sem linha = nenhum", () => {
  const perfil = [{ papel: "enfermagem", modulo: "prescricao", nivel: "ver" }, { papel: "enfermagem", modulo: "fila", nivel: "editar" }, { papel: "medico", modulo: "prescricao", nivel: "decidir" }];
  const n = calcularNiveis("enfermagem", perfil, [{ modulo: "fila", nivel: "ver" }]);
  assert.equal(n.prescricao, "ver"); assert.equal(n.fila, "ver"); assert.equal(n.equipe, "nenhum");
  assert.ok(atende("decidir", "editar")); assert.ok(!atende("ver", "editar")); assert.ok(!atende(undefined, "ver"));
});

test("Acesso: toda ação de receita exige médico e nível decidir", () => {
  assert.deepEqual(ACOES.prontuario.receita_registrar, ["prescricao", "decidir"]);
  assert.ok(SO_MEDICO.has("prontuario.receita_registrar") && SO_MEDICO.has("seguimento.decidir"));
  assert.equal(ACOES.kanban["acao_inexistente"], undefined); // padrão fechado
});

import { montarSecoes, versaoPaciente } from "../supabase/functions/_shared/plano.ts";

test("Plano: seções por regra, obrigatórias e versão do paciente sem dados internos", () => {
  const base = { primeiro_nome: "Ana", peso_kg: 90, conteudos: [], phq: 2, auditc_total: 0, tabagismo: "nunca" } as never;
  const s1 = montarSecoes(base);
  assert.ok(!s1.some((x) => x.id === "tratamento")); // sem receita, sem seção de tratamento
  assert.equal(s1.find((x) => x.id === "mente")!.incluir, false);
  assert.equal(s1.find((x) => x.id === "alerta")!.obrigatoria, false); // sem medicação, sinais de alerta são opcionais
  const s2 = montarSecoes({ ...(base as object), farmaco: "tirzepatida", phq: 8, tabagismo: "atual" } as never);
  assert.ok(s2.find((x) => x.id === "tratamento")!.incluir);
  assert.ok(s2.find((x) => x.id === "alerta")!.obrigatoria); // com medicação, obrigatórios
  assert.ok(s2.find((x) => x.id === "mente")!.incluir && s2.find((x) => x.id === "substancias")!.incluir);
  assert.match(s2.find((x) => x.id === "metas")!.conteudo.metas![0].valor, /85,5 kg/);
  const pv = versaoPaciente({ versao: 1, secoes: s2, personalizacao: {} }, { primeiro_nome: "Ana", marcacoes: {} });
  assert.ok(pv.secoes.every((x: Record<string, unknown>) => !("motivo" in x)));
  assert.ok(!pv.secoes.some((x: { id: string }) => x.id === "aprender")); // sem conteúdo aprovado, seção fica fora
});

test("Prochaska: estágio adapta compromissos e textos do plano", () => {
  const base = { primeiro_nome: "Ana", peso_kg: 90, conteudos: [] } as Record<string, unknown>;
  const pre = montarSecoes({ ...base, estagio_atividade: "pre_contemplacao", estagio_alimentacao: "contemplacao" } as never);
  const chk = pre.find((x) => x.id === "compromissos")!.conteudo.checklist!.map((c) => c.id);
  assert.ok(chk.includes("gosto") && !chk.includes("forca"));
  assert.match(pre.find((x) => x.id === "atividade")!.motivo, /Pré-contemplação/);
  const acao = montarSecoes({ ...base, estagio_atividade: "acao" } as never);
  assert.ok(acao.find((x) => x.id === "compromissos")!.conteudo.checklist!.some((c) => c.id === "forca"));
});

import { decidir, ordenar, plato, noDia, diaSemanaLocal, horaLocal } from "../supabase/functions/_shared/regua.ts";

test("Régua: descadastro, horário, limite, janela e prioridade", () => {
  const cfg = { max_dia: 1, max_semana: 3, hora_inicio: 8, hora_fim: 20, fuso: "America/Sao_Paulo", templates_ativos: false };
  const edu = { id: "dica", gatilho: "dica_semanal", parametros: {}, prioridade: "educativa" as const, essencial: false, validade_horas: 72, ordem: 100 };
  const cli = { ...edu, id: "dose", prioridade: "clinica" as const, essencial: true, ordem: 20 };
  const dia = new Date("2026-12-02T15:00:00Z"); // 12h em São Paulo
  const noite = new Date("2026-12-03T01:00:00Z"); // 22h em São Paulo
  const base = { agora: dia, cfg, optout: false, enviadosHoje: 0, enviadosSemana: 0, janelaAberta: true };
  assert.equal(decidir(edu, base).acao, "enviar");
  assert.equal(decidir(edu, { ...base, optout: true }).acao, "descartar");
  assert.equal(decidir(cli, { ...base, optout: true }).acao, "enviar"); // essencial fura descadastro
  assert.equal(decidir(cli, { ...base, agora: noite }).acao, "esperar"); // nunca fora do horário
  assert.deepEqual(decidir(edu, { ...base, enviadosHoje: 1 }), { acao: "descartar", status: "limite", motivo: "limite de frequência" });
  assert.equal(decidir(cli, { ...base, enviadosHoje: 5 }).acao, "enviar");
  const semJanela = decidir(edu, { ...base, janelaAberta: false });
  assert.equal(semJanela.acao === "esperar" && semJanela.status, "aguardando_janela");
  assert.equal(ordenar([{ regra: edu, paciente_id: "p", chave: "a" }, { regra: cli, paciente_id: "p", chave: "b" }])[0].regra.id, "dose");
  assert.equal(horaLocal(dia, cfg.fuso), 12);
  assert.equal(diaSemanaLocal(dia, cfg.fuso), "Quarta");
});

test("Régua: dia de tratamento e platô de peso", () => {
  assert.ok(noDia(14, 14) && noDia(16, 14) && !noDia(17, 14) && !noDia(null, 14));
  const ag = new Date("2026-12-30T12:00:00Z");
  assert.ok(plato([{ valor: 90, medido_em: "2026-12-05" }, { valor: 90.2, medido_em: "2026-12-15" }, { valor: 90.1, medido_em: "2026-12-28" }], ag));
  assert.ok(!plato([{ valor: 90, medido_em: "2026-12-05" }, { valor: 88, medido_em: "2026-12-15" }, { valor: 87, medido_em: "2026-12-28" }], ag));
});
