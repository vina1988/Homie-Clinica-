// Regressões do canal WhatsApp (dez/2026): CPF fora do histórico, questionários compatíveis com o banco
import { test } from "node:test";
import assert from "node:assert/strict";
import { mascararDocumentos } from "../supabase/functions/_shared/conversa.ts";
import { QUESTIONARIOS } from "../supabase/functions/_shared/questionarios.ts";

test("CPF válido é mascarado no histórico, com ou sem pontuação", () => {
  assert.equal(mascararDocumentos("meu cpf 52998224725"), "meu cpf ***.***.***-25");
  assert.equal(mascararDocumentos("529.982.247-25"), "***.***.***-25");
});
test("números que não são CPF ficam como estão (CEP, peso, telefone)", () => {
  assert.equal(mascararDocumentos("05411-000"), "05411-000");
  assert.equal(mascararDocumentos("12345678901"), "12345678901");
  assert.equal(mascararDocumentos("79 kg"), "79 kg");
});
test("todo questionário tem domínio aceito pelo banco (registro automático não pode falhar)", () => {
  const dominios = ["medico", "nutricional", "mental", "fisico", "enfermagem"];
  for (const q of Object.values(QUESTIONARIOS)) {
    assert.ok(dominios.includes(q.dominio), `${q.id}: ${q.dominio}`);
    assert.ok(Number.isInteger(q.versao) && q.versao > 0, q.id);
  }
});
