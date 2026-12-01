import { test } from "node:test";
import nodeAssert from "node:assert/strict";
const assertEquals = (a: unknown, b: unknown) => nodeAssert.deepStrictEqual(a, b);
const assert = (c: unknown) => nodeAssert.ok(c);
import { primeiroDiaPermitido, gerarSlots, escolherOpcoes, rotuloSlot, idSlot, lerIdSlot, lembretesDevidos, salaAberta, eDiaUtil } from "../supabase/functions/_shared/agenda.ts";

const FER = new Set(["2026-12-25", "2027-01-01"]);
const P = "345f624f-0000-4000-8000-000000000001", Q = "345f624f-0000-4000-8000-000000000002";
const cfg = { antecedencia_dias_uteis: 1, janela_dias: 14, max_opcoes: 9 };
const at = (s: string) => new Date(s);

test("1 dia útil: terça → quarta; sexta → segunda; véspera de Natal → segunda 28", () => {
  assertEquals(primeiroDiaPermitido(at("2026-12-01T11:00:00-03:00"), 1, FER), "2026-12-02");
  assertEquals(primeiroDiaPermitido(at("2026-12-04T09:00:00-03:00"), 1, FER), "2026-12-07");
  assertEquals(primeiroDiaPermitido(at("2026-12-24T16:00:00-03:00"), 1, FER), "2026-12-28");
  assertEquals(primeiroDiaPermitido(at("2026-12-01T23:30:00-03:00"), 1, FER), "2026-12-02"); // 23h30 BRT ainda é terça
  assert(!eDiaUtil("2026-12-25", FER) && !eDiaUtil("2026-12-26", FER) && eDiaUtil("2026-12-28", FER));
});

test("slots respeitam antecedência, duração, ocupados, bloqueios e feriados", () => {
  const disp = [
    { profissional_id: P, dia_semana: 3, inicio: "09:00", fim: "10:00", duracao_min: 20 }, // quarta
    { profissional_id: P, dia_semana: 5, inicio: "09:00", fim: "09:40", duracao_min: 20 }, // sexta
  ];
  const s = gerarSlots({ disp, bloqueios: [{ profissional_id: P, inicio: "2026-12-04T09:00:00-03:00", fim: "2026-12-04T09:20:00-03:00" }],
    ocupados: [{ profissional_id: P, inicio: "2026-12-02T09:20:00-03:00", fim: "2026-12-02T09:40:00-03:00" }],
    feriados: FER, agora: at("2026-12-01T11:00:00-03:00"), cfg: { ...cfg, janela_dias: 4 } });
  assertEquals(s.map((x) => rotuloSlot(x.inicio)), ["Qua 02/12 · 09:00", "Qua 02/12 · 09:40", "Sex 04/12 · 09:20"]);
  // nada hoje (terça) nem antes do 1º dia útil; sexta 25/12 é feriado
  const natal = gerarSlots({ disp, bloqueios: [], ocupados: [], feriados: FER, agora: at("2026-12-22T10:00:00-03:00"), cfg: { ...cfg, janela_dias: 4 } });
  assertEquals(natal.map((x) => rotuloSlot(x.inicio)), ["Qua 23/12 · 09:00", "Qua 23/12 · 09:20", "Qua 23/12 · 09:40"]);
});

test("mesmo horário com dois médicos aparece uma vez; ocupado de um libera o outro", () => {
  const disp = [P, Q].map((id) => ({ profissional_id: id, dia_semana: 3, inicio: "09:00", fim: "09:20", duracao_min: 20 }));
  const s = gerarSlots({ disp, bloqueios: [], ocupados: [{ profissional_id: P, inicio: "2026-12-02T09:00:00-03:00", fim: "2026-12-02T09:20:00-03:00" }],
    feriados: FER, agora: at("2026-12-01T11:00:00-03:00"), cfg: { ...cfg, janela_dias: 1 } });
  assertEquals(s.length, 1);
  assertEquals(s[0].profissional_id, Q);
});

test("opções espalhadas: até 3 por dia, máximo n", () => {
  const disp = [1, 2, 3, 4, 5].map((d) => ({ profissional_id: P, dia_semana: d, inicio: "08:00", fim: "12:00", duracao_min: 10 }));
  const s = gerarSlots({ disp, bloqueios: [], ocupados: [], feriados: FER, agora: at("2026-12-01T11:00:00-03:00"), cfg });
  const o = escolherOpcoes(s, 9);
  assertEquals(o.length, 9);
  assertEquals(o.slice(0, 3).map((x) => rotuloSlot(x.inicio)), ["Qua 02/12 · 08:00", "Qua 02/12 · 10:00", "Qua 02/12 · 11:50"]);
  assert(o.every((x) => rotuloSlot(x.inicio).length <= 24));
});

test("id da linha ida e volta", () => {
  const sl = { profissional_id: P, inicio: at("2026-12-02T09:20:00-03:00"), fim: at("2026-12-02T09:40:00-03:00"), duracao_min: 20 };
  const r = lerIdSlot(idSlot(sl))!;
  assertEquals(r.profissional_id, P);
  assertEquals(+r.inicio, +sl.inicio);
  assertEquals(lerIdSlot("ag:s:xx:1"), null);
});

test("lembretes: véspera, 1 h e link, cada um uma vez", () => {
  const ini = at("2026-12-02T09:20:00-03:00"), c = { lembrete_vespera: true, lembrete_1h: true, lembrete_link: true };
  assertEquals(lembretesDevidos(ini, at("2026-12-01T11:00:00-03:00"), {}, c), ["vespera"]);
  assertEquals(lembretesDevidos(ini, at("2026-12-01T11:00:00-03:00"), { vespera: "x" }, c), []);
  assertEquals(lembretesDevidos(ini, at("2026-12-02T08:15:00-03:00"), { vespera: "x" }, c), ["h1"]);
  assertEquals(lembretesDevidos(ini, at("2026-12-02T09:05:00-03:00"), { vespera: "x", h1: "x" }, c), ["link"]);
  // marcou em cima da hora (equipe): manda só o que cabe
  assertEquals(lembretesDevidos(ini, at("2026-12-02T09:00:00-03:00"), {}, c), ["link"]);
});

test("sala abre 10 min antes e fecha 60 min após o fim", () => {
  const i = at("2026-12-02T09:20:00-03:00"), f = at("2026-12-02T09:40:00-03:00");
  assert(!salaAberta(i, f, at("2026-12-02T09:05:00-03:00"), 10));
  assert(salaAberta(i, f, at("2026-12-02T09:11:00-03:00"), 10));
  assert(!salaAberta(i, f, at("2026-12-02T10:41:00-03:00"), 10));
});
