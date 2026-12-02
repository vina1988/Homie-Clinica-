// Integração da landing: mapeamento seguro das respostas, códigos de origem, número brasileiro e rótulo de IA
import { test } from "node:test";
import assert from "node:assert/strict";
import { mapearRespostasLanding } from "../supabase/functions/_shared/mapa-landing.ts";
import { extrairCodigos, mensagemAvaliacaoRecebida, semCodigos } from "../supabase/functions/_shared/origem.ts";
import { variantesBR } from "../supabase/functions/_shared/conversa.ts";
import { rotuloIA } from "../supabase/functions/_shared/experiencia.ts";
import { TRIAGEM_INICIAL, COMPLEMENTO_PERFIL } from "../supabase/functions/_shared/questionarios.ts";

test("landing: só preenche no motor o que é inequívoco e usa campos que existem na triagem", () => {
  const { respostas, revisar } = mapearRespostasLanding({ peso_kg: "92,5", altura_cm: "168", gestacao: "nao", pressao_casa: "13 por 8", condicoes: ["diabetes", "pancreatite_vesicula"], medicamentos_em_uso: "losartana 50 mg" });
  assert.deepEqual(respostas, { peso_kg: 92.5, altura_cm: 168, gestante: false, pa_autorrelato: "13 por 8" });
  // campos que a triagem v4 pergunta ou deriva, mais os do complemento do perfil
  const campos = new Set([...TRIAGEM_INICIAL.itens, ...COMPLEMENTO_PERFIL.itens].flatMap((i) => [i.campo, ...(i.preenche ?? [])]));
  for (const k of Object.keys(respostas)) assert.ok(campos.has(k), `campo ${k} não existe na triagem`);
  assert.equal(respostas.comorbidades, undefined, "condições agrupadas da landing não podem marcar a pergunta como respondida");
  assert.ok(revisar.some((r) => r.grave && /pancreatite/.test(r.valor)), "pancreatite/vesícula vai para o médico como atenção");
  assert.ok(revisar.some((r) => /losartana/.test(r.valor)));
});
test("landing: valores fora da faixa não entram (o WhatsApp pergunta de novo)", () => {
  const { respostas } = mapearRespostasLanding({ peso_kg: "9", altura_cm: "1,68" });
  assert.deepEqual(respostas, {});
});
test("códigos de origem: HM e referência de botão", () => {
  assert.deepEqual(extrairCodigos("Oi! Meu código de avaliação é hm-4f2k7."), { codigoAvaliacao: "HM-4F2K7" });
  assert.deepEqual(extrairCodigos("Olá! Quero falar com a equipe da Homie. (#LP-HERO.bolt.lancamento_dez26)").ref, { botao: "LP-HERO", canal: "bolt", campanha: "lancamento_dez26" });
  assert.deepEqual(extrairCodigos("quero emagrecer"), {});
  assert.equal(extrairCodigos("HM-0O1I5").codigoAvaliacao, undefined, "letras ambíguas não fazem parte do alfabeto");
  assert.equal(semCodigos("Olá! Quero falar com a equipe da Homie. (#LP-HERO.bolt)"), "Olá! Quero falar com a equipe da Homie.");
});
test("mensagem de avaliação recebida: transparência sobre IA e sem nome de parceiro", () => {
  const t = mensagemAvaliacaoRecebida("Maria", "HM-4F2K7", "Diretor técnico: Fulano, CRM-RJ 000");
  assert.match(t, /HM-4F2K7/); assert.match(t, /assistente de IA/); assert.match(t, /sempre de um médico/);
  assert.doesNotMatch(t, /bolt/i);
});
test("celular brasileiro com e sem o nono dígito", () => {
  assert.deepEqual(variantesBR("5511970985331"), ["5511970985331", "551170985331"]);
  assert.deepEqual(variantesBR("551170985331"), ["551170985331", "5511970985331"]);
  assert.deepEqual(variantesBR("551133334444"), ["551133334444"], "fixo não ganha nono dígito");
  assert.deepEqual(variantesBR("14155550123"), ["14155550123"]);
});
test("rótulo de IA nas mensagens geradas", () => {
  assert.equal(rotuloIA("Beba água."), "*Assistente de IA*\nBeba água.");
  assert.match(rotuloIA("Beba água.", true), /revisado pela equipe/);
});
