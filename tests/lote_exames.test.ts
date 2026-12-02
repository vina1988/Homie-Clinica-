// Vários exames enviados de uma vez: só o primeiro do lote responde, com a contagem total.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loteDeExames } from "../supabase/functions/_shared/conversa.ts";
import { seriaRepeticao } from "../supabase/functions/_shared/experiencia.ts";

function fake(arquivos: { id: string; created_at: string }[]) {
  const q: any = {
    _head: false,
    select(_c: string, o?: { head?: boolean }) { this._head = !!o?.head; return this; },
    eq() { return this; }, gte() { return this; }, order() { return this; },
    then(res: (v: unknown) => void) { res(this._head ? { count: arquivos.length } : { data: arquivos }); },
  };
  return { from: () => Object.create(q) };
}

test("lote: o arquivo mais antigo responde com o total", async () => {
  const agora = Date.now();
  const arqs = [0, 1, 2].map((i) => ({ id: "a" + i, created_at: new Date(agora - 3000 + i * 500).toISOString() }));
  const s = fake(arqs);
  assert.deepEqual(await loteDeExames(s, "p", "a0", 0), { responder: true, total: 3 });
  assert.deepEqual(await loteDeExames(s, "p", "a1", 0), { responder: false, total: 0 });
  assert.deepEqual(await loteDeExames(s, "p", "a2", 0), { responder: false, total: 0 });
});

test("lote: arquivo sozinho responde", async () => {
  const s = fake([{ id: "x", created_at: new Date().toISOString() }]);
  assert.deepEqual(await loteDeExames(s, "p", "x", 0), { responder: true, total: 1 });
});

test("confirmação de exame pode se repetir sem virar ajuda", () => {
  const ult = { conteudo: "exame recebido (1)", em: new Date().toISOString() };
  assert.equal(seriaRepeticao("exame recebido (1)", ult), false);
});
