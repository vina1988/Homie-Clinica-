// Governança de IA: trava de validação por categoria e detector de risco (Etapa 1 do modelo híbrido)
import { test } from "node:test";
import assert from "node:assert/strict";
import { decidirModo, prazoDe, avisoEmRevisao, type Politica } from "../supabase/functions/_shared/ia_saida.ts";
import { triarTexto } from "../supabase/functions/_shared/engine.ts";

const pol = (modo: Politica["modo"], nunca = false, prazo = 4): Politica => ({ categoria: "x", modo, nunca_libera: nunca, prazo_horas: prazo });

test("modo segue a política da categoria", () => {
  assert.equal(decidirModo(pol("direto"), false), "direto");
  assert.equal(decidirModo(pol("validacao"), false), "validacao");
  assert.equal(decidirModo(pol("humano", true), false), "humano");
});

test("categoria desconhecida nunca sai direto", () => {
  assert.equal(decidirModo(null, false), "validacao");
});

test("categoria que nunca libera não sai direto nem se a política estiver errada", () => {
  assert.equal(decidirModo(pol("direto", true), false), "validacao");
});

test("paciente que recusou a IA vai sempre para humano", () => {
  assert.equal(decidirModo(pol("direto"), true), "humano");
  assert.equal(decidirModo(pol("validacao"), true), "humano");
});

test("prazo soma as horas da política, com mínimo de 15 minutos", () => {
  const t0 = new Date("2026-12-01T12:00:00Z");
  assert.equal(prazoDe(pol("validacao", false, 4), t0).toISOString(), "2026-12-01T16:00:00.000Z");
  assert.equal(prazoDe(pol("validacao", false, 0), t0).toISOString(), "2026-12-01T12:15:00.000Z");
});

test("aviso de revisão diz o prazo e a saída de urgência", () => {
  const m = avisoEmRevisao(new Date(Date.now() + 4 * 3600_000));
  assert.match(m, /até 4 horas/);
  assert.match(m, /equipe/);
});

test("ideação suicida e autolesão são alerta imediato", () => {
  for (const t of ["às vezes tenho vontade de morrer", "penso em me machucar", "não aguento mais viver assim"]) {
    const r = triarTexto(t);
    assert.ok(r.alerta && r.codigos.includes("ideacao_suicida"), t);
  }
});

test("sinais de risco alimentar viram cuidado (humano em horas), não alerta de pronto-socorro", () => {
  const casos: [string, string][] = [
    ["depois do almoço eu provoco o vômito", "purgacao"],
    ["tomo laxante pra emagrecer mais rápido", "laxante_para_emagrecer"],
    ["com a caneta fico 2 dias sem comer", "restricao_grave"],
    ["tenho compulsão à noite", "compulsao"],
    ["tenho nojo do meu corpo", "imagem_corporal"],
  ];
  for (const [t, c] of casos) {
    const r = triarTexto(t);
    assert.ok(r.cuidado.includes(c), `${t} → ${c} (veio ${r.cuidado})`);
    assert.equal(r.alerta, false, t);
  }
});

test("mensagens comuns não disparam cuidado", () => {
  for (const t of ["comi bem hoje", "quando chega a caneta?", "estou com menos fome, é normal?"]) {
    assert.deepEqual(triarTexto(t).cuidado, [], t);
  }
});
