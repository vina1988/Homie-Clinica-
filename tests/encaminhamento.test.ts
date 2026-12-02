import { test } from "node:test";
import assert from "node:assert/strict";

test("Carta padrão de encaminhamento usa só dados do prontuário e traduz o CID", async () => {
  const { cartaPadrao } = await import("../supabase/functions/_shared/encaminhamento.ts");
  const r = { nome: "Ana Teste", sexo: "F", idade: 31, etapa: "nao_elegivel", imc: 21.5, triagem: "sem indicação de medicação", alertas: ["Lactação"], gestacao: "amamentando",
    problemas: ["Hipotireoidismo (CID-10 E03.9)"], medicamentos: ["Levotiroxina"], alergias: [], cirurgias: [], antecedentes: [], exames: ["TSH: 3,1 mUI/L"], tratamento_atual: null, peso: "55 kg" };
  const c = cartaPadrao(r as never, { especialidade: "endocrinologia", motivo: "Reavaliar indicação de tratamento com exame recente.", pergunta: "Há indicação de farmacoterapia?", urgencia: "rotina", cids: ["e039"] });
  assert.ok(c.startsWith("Ao(À) colega de Endocrinologia"));
  assert.ok(c.includes("E03.9 Hipotireoidismo não especificado"));
  assert.ok(c.includes("IMC 21,5") && c.includes("amamentando") && c.includes("Levotiroxina"));
  assert.ok(c.includes("contra-referência"));
});

test("PDF da carta sai com título e cabeçalho próprios", async () => {
  const { gerarPdfRegistro } = await import("../supabase/functions/_shared/assinatura.ts");
  const pdf = await gerarPdfRegistro({ clinica: "Homie", id: "00000000-0000-0000-0000-000000000000", modalidade: "encaminhamento", fim: new Date().toISOString(),
    titulo: "Encaminhamento médico", cabecalho: ["Para: Endocrinologia (rotina)", "Paciente: Ana Teste"], paciente: { nome: "Ana Teste" }, profissional: { nome: "Dr. Teste" },
    campos: [{ rotulo: "", texto: "Ao(À) colega,\n\nEncaminho a paciente." }] });
  const bytes = await pdf.save();
  assert.ok(bytes.length > 1000);
  assert.equal(pdf.getTitle(), "Encaminhamento médico 00000000");
});
