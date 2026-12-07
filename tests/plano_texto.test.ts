// Mensagem de publicação do plano: 1ª versão anuncia; republicação diz que foi atualizado (revisão do canal, 07/12/2026)
import { test } from "node:test";
import assert from "node:assert/strict";
import { textoPlanoPublicado } from "../supabase/functions/_shared/plano.ts";

test("1ª versão: plano pronto, com o nome", () => {
  assert.match(textoPlanoPublicado("Ana", 1), /^Ana, seu plano de cuidado está pronto!/);
  assert.match(textoPlanoPublicado("", null), /^Seu plano de cuidado está pronto!/);
});
test("2ª versão em diante: atualizado, sem repetir 'está pronto'", () => {
  const t = textoPlanoPublicado("Ana", 2);
  assert.match(t, /foi atualizado/);
  assert.doesNotMatch(t, /está pronto/);
  assert.match(t, /menu > Meu plano/);
});
