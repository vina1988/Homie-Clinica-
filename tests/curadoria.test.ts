import { test } from "node:test";
import assert from "node:assert/strict";
import { selecionarConteudos, versaoPaciente, type Conteudo, type DadosPlano } from "../supabase/functions/_shared/plano.ts";

const c = (id: string, x: Partial<Conteudo>): Conteudo => ({ id, titulo: id, fonte: "f", tipo: "video", url: "https://x/" + id, pilar: "habitos", ...x });
const base = (x: Partial<DadosPlano> = {}): DadosPlano => ({ primeiro_nome: "Ana", conteudos: [], fase: "tratamento", ...x });

test("no máximo 6, no máximo 2 por pilar, começa por um curto", () => {
  const conteudos = Array.from({ length: 12 }, (_, i) => c("a" + i, { pilar: i % 2 ? "atividade_fisica" : "habitos", formato: i === 7 ? "curto" : "longo", tipo: "palestra" }));
  const r = selecionarConteudos(base({ conteudos }));
  assert.ok(r.length <= 6);
  const por: Record<string, number> = {}; for (const x of r) por[x.pilar] = (por[x.pilar] ?? 0) + 1;
  assert.ok(Object.values(por).every((n) => n <= 2));
  assert.equal(r[0].ocasiao, "hoje");
  assert.ok(r.filter((x) => x.formato === "longo").length <= 2);
});

test("respeita fase e estágio do paciente", () => {
  const conteudos = [
    c("so-manut", { fases: ["manutencao"], formato: "curto" }),
    c("acao", { pilar: "atividade_fisica", estagios: ["acao"], formato: "curto" }),
    c("pre", { pilar: "atividade_fisica", estagios: ["pre_contemplacao"], formato: "curto" }),
  ];
  const ids = selecionarConteudos(base({ conteudos, estagio_atividade: "pre_contemplacao" })).map((x) => x.id);
  assert.deepEqual(ids.sort(), ["pre"]);
});

test("sem álcool nem cigarro, conteúdo de substâncias não entra; um livro só", () => {
  const conteudos = [c("alc", { pilar: "substancias", formato: "curto" }), c("l1", { tipo: "livro", formato: "longo" }), c("l2", { tipo: "livro", formato: "longo", pilar: "estresse_saude_mental" })];
  const r = selecionarConteudos(base({ conteudos, tabagismo: "nunca", auditc_total: 0 }));
  assert.ok(!r.some((x) => x.id === "alc"));
  assert.equal(r.filter((x) => x.tipo === "livro").length, 1);
});

test("nota interna da curadoria não vai para o paciente", () => {
  const plano = { versao: 1, publicado_em: null, secoes: [{ id: "aprender", titulo: "t", incluir: true, motivo: "m", conteudo: { conteudos: [c("x", { avisos: "estigma", motivo_curadoria: "interno", fases: ["tratamento"] })] } }] };
  const v = versaoPaciente(plano, { primeiro_nome: "Ana", marcacoes: {} });
  const item = v.secoes[0].conteudo.conteudos[0] as Record<string, unknown>;
  assert.equal(item.avisos, undefined); assert.equal(item.motivo_curadoria, undefined); assert.equal(item.fases, undefined);
});
