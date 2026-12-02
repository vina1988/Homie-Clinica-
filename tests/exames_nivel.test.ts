import { test } from "node:test";
import assert from "node:assert/strict";
import { classificarExame } from "../supabase/functions/_shared/prontuario.ts";

test("faixa do laudo tem prioridade sobre o catálogo", () => {
  assert.equal(classificarExame("ldl", 140, null, 160).nivel, "normal");
  assert.equal(classificarExame("ldl", 140).nivel, "limitrofe"); // catálogo 130: 7,7% acima
});
test("até 10% fora é limítrofe; além disso, alterado", () => {
  assert.equal(classificarExame(null, 105, 0, 100).nivel, "limitrofe");
  assert.equal(classificarExame(null, 125, 0, 100).nivel, "alterado");
  assert.equal(classificarExame(null, 50, 60, 200).nivel, "alterado");
});
test("alertas de segurança do GLP-1 viram crítico", () => {
  assert.equal(classificarExame("lipase", 200).nivel, "critico");
  assert.equal(classificarExame("triglicerides", 520).nivel, "critico");
  assert.equal(classificarExame("tfg", 25).nivel, "critico");
  assert.equal(classificarExame("beta_hcg", 30).nivel, "critico");
});
test("HbA1c: pré-diabetes limítrofe, diabetes alterado", () => {
  assert.equal(classificarExame("hba1c", 6.0).nivel, "limitrofe");
  assert.equal(classificarExame("hba1c", 7.2).nivel, "alterado");
  assert.equal(classificarExame("hba1c", 5.2).nivel, "normal");
});
test("resultado em texto depende da marcação do laudo", () => {
  assert.equal(classificarExame(null, null, null, null, null).nivel, "sem_referencia");
  assert.equal(classificarExame(null, null, null, null, "*").nivel, "alterado");
});

test("CID-10 oficial: normaliza formatos, rejeita código inexistente e busca sem acento", async () => {
  const { normalizarCid, buscarCid } = await import("../supabase/functions/_shared/cid10.ts");
  assert.equal(normalizarCid("e660"), "E66.0");
  assert.equal(normalizarCid("E66,9"), "E66.9");
  assert.equal(normalizarCid("E03"), "E03");
  assert.equal(normalizarCid("J45.7"), null);
  assert.equal(normalizarCid("Puran T4"), null);
  assert.ok(buscarCid("hipotireoidismo").some((c) => c.codigo.startsWith("E03")));
  assert.equal(buscarCid("E66")[0].codigo, "E66");
});
