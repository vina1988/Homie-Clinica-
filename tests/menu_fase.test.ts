// O menu do WhatsApp respeita a fase da jornada: quem ainda não tem plano de cuidado não registra check-in,
// não vê evolução nem receita (caso de 02/12/2026: "Minha evolução" aberta por paciente em avaliação).
import { test } from "node:test";
import assert from "node:assert/strict";
import { faseDoPaciente, menuDaFase, podeAbrir } from "../supabase/functions/_shared/menu.ts";

test("fases a partir da etapa", () => {
  assert.equal(faseDoPaciente(null), "prospect");
  assert.equal(faseDoPaciente("triagem"), "prospect");
  assert.equal(faseDoPaciente("aguardando_medico"), "avaliacao");
  assert.equal(faseDoPaciente("em_tratamento"), "tratamento");
  assert.equal(faseDoPaciente("nao_elegivel"), "sem_medicacao");
  assert.equal(faseDoPaciente("encerrado"), "inativo");
});

test("paciente em avaliação não abre evolução, check-in nem receita", () => {
  for (const id of ["m:evolucao", "m:checkin", "m:receita", "m:plano", "ev:x", "cont:c1"]) assert.equal(podeAbrir(id, "aguardando_medico"), false, id);
  for (const id of ["m:arquivos", "m:sintoma", "m:privacidade", "humano", "status", "ag:minha"]) assert.equal(podeAbrir(id, "aguardando_medico"), true, id);
});

test("quem ainda não começou só vê o caminho de entrada", () => {
  const ids = menuDaFase("novo").map((i) => i.id);
  assert.deepEqual(ids, ["m:comecar", "m:como", "m:privacidade", "humano"]);
  assert.equal(podeAbrir("m:sintoma", "novo"), false);
});

test("em tratamento: menu completo", () => {
  const ids = menuDaFase("em_tratamento").map((i) => i.id);
  for (const id of ["m:checkin", "m:evolucao", "m:receita"]) assert.ok(ids.includes(id), id);
  assert.ok(ids.length <= 10, "lista do WhatsApp aceita até 10 linhas");
});

test("títulos do menu cabem em 24 caracteres em todas as fases", () => {
  for (const e of ["novo", "aguardando_medico", "em_tratamento", "nao_elegivel", "pausado"]) for (const i of menuDaFase(e)) assert.ok(i.titulo.length <= 24, i.titulo);
});
