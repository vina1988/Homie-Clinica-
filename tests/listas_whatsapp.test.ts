// O WhatsApp corta o título de cada opção de lista em 24 caracteres. Perguntas de escolha com mais de 3 opções
// viram lista; os títulos precisam caber inteiros, sem corte no meio da palavra.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TRIAGEM_INICIAL, SEGUIMENTO_SEMANAL } from "../supabase/functions/_shared/questionarios.ts";

test("títulos de opções em lista cabem em 24 caracteres", () => {
  const longos: string[] = [];
  for (const q of [TRIAGEM_INICIAL, SEGUIMENTO_SEMANAL]) {
    for (const it of q.itens) {
      if (it.tipo === "escolha" && (it.opcoes?.length ?? 0) > 3) {
        for (const o of it.opcoes!) if (o.titulo.length > 24) longos.push(`${q.id}/${it.id}: ${o.titulo}`);
      }
    }
  }
  assert.equal(longos.length, 0, "Títulos longos: " + longos.join("; "));
});
