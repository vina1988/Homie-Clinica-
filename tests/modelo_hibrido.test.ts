// Etapas 2 e 3 do modelo híbrido: escolha de conteúdo do agente, rastreio, régua recorrente, copiloto e indicador-guia
import { test } from "node:test";
import assert from "node:assert/strict";
import { escolherConteudos, type Conteudo } from "../supabase/functions/_shared/agentes.ts";
import { avaliarRastreio, rodadaRecorrente, RASTREIO_BEM_ESTAR } from "../supabase/functions/_shared/rastreio.ts";
import { resumoCopiloto, indicadorGuia } from "../supabase/functions/_shared/copiloto.ts";

const BIB: Conteudo[] = [
  { id: "1", chave: "alim_enjoo", versao: 1, titulo: "Enjoo no começo do tratamento", conteudo: "Coma porções menores e devagar. Evite frituras.", tags: ["enjoo", "nausea", "vomito"] },
  { id: "2", chave: "alim_proteina", versao: 1, titulo: "Proteína em todas as refeições", conteudo: "Inclua ovos, frango, peixe e feijão.", tags: ["proteina", "musculo"] },
  { id: "3", chave: "alim_alcool", versao: 1, titulo: "Bebida alcoólica", conteudo: "O álcool piora o enjoo.", tags: ["alcool", "cerveja", "vinho"] },
];

test("agente escolhe o conteúdo aprovado mais próximo da pergunta", () => {
  assert.equal(escolherConteudos("estou com muito enjoo depois do almoço", BIB)[0].chave, "alim_enjoo");
  assert.equal(escolherConteudos("posso tomar uma cerveja no fim de semana?", BIB)[0].chave, "alim_alcool");
  assert.equal(escolherConteudos("quanto de proteína devo comer?", BIB)[0].chave, "alim_proteina");
});

test("sem conteúdo aprovado parecido, o agente não recebe nada (e não responde)", () => {
  assert.deepEqual(escolherConteudos("qual o melhor horário para correr?", BIB), []);
  assert.deepEqual(escolherConteudos("ok", BIB), []);
});

test("rastreio tem 9 perguntas e títulos de opção cabem no WhatsApp (24 caracteres)", () => {
  assert.equal(RASTREIO_BEM_ESTAR.itens.length, 9);
  for (const it of RASTREIO_BEM_ESTAR.itens) for (const o of it.opcoes ?? []) assert.ok(o.titulo.length <= 24, o.titulo);
});

test("rastreio: comportamento compensatório é prioridade alta em 4 h", () => {
  const r = avaliarRastreio({ phq2: [0, 0], gad2: [0, 0], alimentar: { perda_controle: 1, compensacao: true, restricao: false }, exercicio: {} });
  assert.equal(r.acoes.length, 1);
  assert.equal(r.acoes[0].tipo, "saude_mental");
  assert.equal(r.acoes[0].prioridade, "alta");
  assert.equal(r.acoes[0].horas, 4);
});

test("rastreio: PHQ-2 e GAD-2 positivos a partir de 3; dor no peito ao esforço vai para o médico", () => {
  const r = avaliarRastreio({ phq2: [2, 1], gad2: [1, 2], alimentar: {}, exercicio: { alerta_esforco: true } });
  assert.equal(r.escores.phq2, 3);
  assert.equal(r.escores.gad2, 3);
  const tipos = r.acoes.map((a) => a.tipo);
  assert.ok(tipos.includes("retorno"));
  assert.equal(tipos.filter((t) => t === "saude_mental").length, 2);
});

test("rastreio: tudo negativo não gera tarefa", () => {
  const r = avaliarRastreio({ phq2: [1, 0], gad2: [0, 1], alimentar: { perda_controle: 1, compensacao: false, restricao: false }, exercicio: { alerta_esforco: false, dor_articular: false } });
  assert.deepEqual(r.acoes, []);
});

test("régua recorrente: dia 7, depois a cada 28 dias, com tolerância de 1 dia", () => {
  assert.equal(rodadaRecorrente(7, 7, 28), 0);
  assert.equal(rodadaRecorrente(35, 7, 28), 1);
  assert.equal(rodadaRecorrente(36, 7, 28), 1);
  assert.equal(rodadaRecorrente(20, 7, 28), null);
  assert.equal(rodadaRecorrente(3, 7, 28), null);
});

test("copiloto: motivos e rascunho seguem o sinal principal", () => {
  const agora = new Date("2026-12-01T12:00:00Z");
  const base = { paciente_id: "p", nome: "Maria Silva", etapa: "em_tratamento", tarefa_max: null, tarefas_abertas: 0, ea_max: null, ultimo_checkin: "2026-11-15T12:00:00Z", humor: 7, perda_pct: 3, sem_resposta_21d: 0, ia_pendentes: 0, risco: 15 };
  const r = resumoCopiloto(base, agora);
  assert.ok(r.motivos.includes("sem check-in há 16 dias"));
  assert.match(r.rascunho, /^Oi, Maria!/);
  assert.match(r.rascunho, /Sentimos sua falta/);
  const ea = resumoCopiloto({ ...base, ea_max: 3, ultimo_checkin: "2026-11-30T12:00:00Z" }, agora);
  assert.ok(ea.motivos.some((m) => m.includes("evento adverso grave")));
  assert.match(ea.rascunho, /sintoma/);
});

test("indicador-guia: só conta perda ≥ 5%, ativo e sem evento grave", () => {
  const r = indicadorGuia([
    { paciente_id: "a", inicio: "x", ativo: true, peso_inicial: 100, peso_24s: 94, ea_grave: false },
    { paciente_id: "b", inicio: "x", ativo: true, peso_inicial: 100, peso_24s: 97, ea_grave: false },
    { paciente_id: "c", inicio: "x", ativo: false, peso_inicial: 100, peso_24s: 90, ea_grave: false },
    { paciente_id: "d", inicio: "x", ativo: true, peso_inicial: 100, peso_24s: 90, ea_grave: true },
  ]);
  assert.deepEqual(r, { elegiveis: 4, sucesso: 1, pct: 25 });
});
