// Regras de experiência do canal: frustração, prazos honestos, antirrepetição, ajuda contextual
import { test } from "node:test";
import assert from "node:assert/strict";
import { sinalFrustracao, prazoEquipe, seriaRepeticao, ajudaContextual, precisaAvisoHumano } from "../supabase/functions/_shared/experiencia.ts";

test("frustração: mensagens curtas de quem está perdido", () => {
  for (const t of ["?", "???", "como assim?", "Como assim", "não entendi", "travou?", "erro", "alô", "e aí??", "ninguém responde?"]) assert.ok(sinalFrustracao(t), t);
});
test("frustração: perguntas reais e respostas não disparam", () => {
  for (const t of ["como assim tenho que mandar o exame?", "79", "Não", "ok", "quero meu receituário", "Qual a dose?", ""]) assert.ok(!sinalFrustracao(t), t);
});
test("prazo da equipe acompanha o horário de São Paulo (8h às 20h)", () => {
  assert.equal(prazoEquipe(new Date("2026-12-02T13:00:00Z")), "nas próximas 2 horas"); // 10h
  assert.equal(prazoEquipe(new Date("2026-12-02T22:30:00Z")), "ainda hoje ou amanhã cedo, a partir das 8h"); // 19h30
  assert.equal(prazoEquipe(new Date("2026-12-02T23:45:00Z")), "amanhã a partir das 8h"); // 20h45
  assert.equal(prazoEquipe(new Date("2026-12-02T08:00:00Z")), "hoje a partir das 8h"); // 5h
});
test("antirrepetição: mesma resposta em 30 min é barrada; menu e perguntas de reforço podem repetir", () => {
  const agora = new Date("2026-12-02T13:00:00Z"), ult = { conteudo: "email inválido", em: "2026-12-02T12:59:00Z" };
  assert.ok(seriaRepeticao("email inválido", ult, agora));
  assert.ok(!seriaRepeticao("email inválido", { ...ult, em: "2026-12-02T12:00:00Z" }, agora));
  assert.ok(!seriaRepeticao("menu", { conteudo: "menu", em: ult.em }, agora));
  assert.ok(!seriaRepeticao("reforço peso", { conteudo: "reforço peso", em: ult.em }, agora));
  assert.ok(!seriaRepeticao("outra coisa", ult, agora));
});
test("ajuda contextual: sempre explica o passo e sempre oferece a equipe, com no máximo 3 botões", () => {
  for (const e of ["questionario", "coleta_dados", "aguardando_medico", "consent_canal", "acompanhamento"]) {
    const a = ajudaContextual(e, { qid: "triagem_inicial", campo: "cpf" });
    assert.ok(a.botoes.length <= 3 && a.botoes.some((b) => b.id === "humano"), e);
    assert.ok(a.botoes.every((b) => b.titulo.length <= 20), `${e}: título de botão passa de 20 caracteres`);
    assert.ok(a.rotulo.startsWith("ajuda:"));
  }
  assert.match(ajudaContextual("coleta_dados", { campo: "cpf" }).texto, /CPF/);
});
test("aviso no modo humano: no máximo um por hora", () => {
  const agora = new Date("2026-12-02T13:00:00Z");
  assert.ok(precisaAvisoHumano(null, agora));
  assert.ok(!precisaAvisoHumano("2026-12-02T12:30:00Z", agora));
  assert.ok(precisaAvisoHumano("2026-12-02T11:30:00Z", agora));
});
test("antirrepetição não atrapalha pedidos repetidos legítimos (andamento, receita, ok)", () => {
  const agora = new Date("2026-12-02T13:00:00Z"), em = "2026-12-02T12:59:00Z";
  for (const c of ["status: Sua avaliação está com o médico", "receita", "Combinado! O médico revisa", "Por nada! Se precisar"]) assert.ok(!seriaRepeticao(c, { conteudo: c, em }, agora), c);
});

// Modo humano: nunca deixar o paciente sem retorno quando ele cobra resposta (caso de 02/12/2026)
import { avisoModoHumano, comandoNoModoHumano } from "../supabase/functions/_shared/experiencia.ts";
test("modo humano: comandos continuam automáticos", () => {
  assert.equal(comandoNoModoHumano("menu", "Menu"), true);
  assert.equal(comandoNoModoHumano("", "andamento"), true);
  assert.equal(comandoNoModoHumano("", "fico no seu aguardo"), false);
});
test("modo humano: '?' ou 'humano' 1 min depois do aviso recebem lembrete; agradecimento não", () => {
  const agora = new Date("2026-12-02T03:03:31Z");
  const esc = { conteudo: "escalonado", em: "2026-12-02T03:02:22Z" };
  assert.equal(avisoModoHumano(esc, "fico no seu aguardo", agora), null);
  assert.equal(avisoModoHumano(esc, "?", agora), "lembrete");
  assert.equal(avisoModoHumano(esc, "humano", agora), "lembrete");
  const lemb = { conteudo: "ack humano: lembrete", em: "2026-12-02T03:03:31Z" };
  assert.equal(avisoModoHumano(lemb, "?", new Date("2026-12-02T03:05:00Z")), null);
  assert.equal(avisoModoHumano(lemb, "consulta", new Date("2026-12-02T03:14:00Z")), "lembrete");
  assert.equal(avisoModoHumano(null, "oi"), "primeiro");
});

// Estratificação: o que vira tarefa no modo humano (caso de 02/12/2026: "?", "humano", "Menu" viraram tarefa)
import { mensagemRelevante } from "../supabase/functions/_shared/experiencia.ts";
test("mensagens descartáveis não viram tarefa", () => {
  for (const t of ["?", "??", "humano", "Menu", "fico no seu aguardo", "Ok", "obrigado!", "oi", "tem alguém aí?", "👍", "consulta"]) {
    const esperado = t === "consulta";
    assert.equal(mensagemRelevante(t), esperado, t);
  }
});
test("mensagens com conteúdo viram tarefa", () => {
  for (const t of ["Estou com enjoo desde ontem", "Posso trocar o horário da consulta?", "Qual o valor do plano integrado?"]) assert.equal(mensagemRelevante(t), true, t);
  assert.equal(mensagemRelevante("", "audio"), true);
});
