import { test } from "node:test";
import assert from "node:assert/strict";
import { lerCertificado, gerarPdfRegistro, assinarPdf } from "../supabase/functions/_shared/assinatura.ts";

// Certificados de TESTE autoassinados (senha "senha123"), gerados com openssl; não têm valor jurídico.
const dir = new URL("./fixtures/", import.meta.url);

for (const arq of ["cert-teste-autoassinado.pfx", "cert-teste-legado.pfx"]) {
  test(`lê ${arq} e recusa senha errada`, async () => {
    const pfx = await Deno.readFile(new URL(arq, dir));
    assert.throws(() => lerCertificado(pfx, "errada"), /senha/);
    const m = lerCertificado(pfx, "senha123");
    assert.equal(m.titular, "MEDICO TESTE");
    assert.equal(m.cpf_mascarado, "***.***.789-09");
    assert.ok(new Date(m.valido_ate) > new Date(m.valido_de));
  });
}

test("gera o PDF do registro e assina (CMS destacado, SHA-256)", async () => {
  const pdf = await gerarPdfRegistro({ clinica: "Homie", id: "00000000-0000-4000-8000-000000000000", modalidade: "video", fim: new Date().toISOString(),
    paciente: { nome: "Paciente Teste" }, profissional: { nome: "Médico Teste", conselho: "CRM", registro: "1", uf: "SP" },
    campos: [{ rotulo: "Conduta", texto: "Manter dose; retorno em 4 semanas ≥ ok." }, { rotulo: "Vazio", texto: "" }] });
  const r = await assinarPdf(pdf, await Deno.readFile(new URL("cert-teste-autoassinado.pfx", dir)), "senha123", { nome: "Médico Teste", local: "Homie", motivo: "teste" });
  const txt = new TextDecoder("latin1").decode(r.bytes);
  assert.match(txt, /\/SubFilter \/adbe\.pkcs7\.detached/);
  assert.match(txt, /\/ByteRange \[0 \d+ \d+ \d+\]/);
  assert.equal(r.sha256.length, 64);
});
