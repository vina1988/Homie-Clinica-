/**
 * Envia cada nova linha da planilha do quiz (Google Forms/Sheets do parceiro) para a Homie, assinada.
 *
 * Instalação (na planilha do parceiro, por quem tem acesso a ela):
 *  1. Extensões → Apps Script → cole este arquivo.
 *  2. Configurações do projeto → Propriedades do script:
 *       HOMIE_URL    = https://bxtyexmhaitxpvhkloeh.supabase.co/functions/v1/intake-site?canal=bolt
 *       HOMIE_SEGREDO = (o mesmo valor de WEBHOOK_SECRET_BOLT no Supabase; nunca no código)
 *  3. Acionadores → Adicionar → enviarNovas → "Baseado em tempo, a cada 5 minutos" (ou "Ao enviar formulário").
 *  4. Rode enviarNovas uma vez à mão para autorizar.
 *
 * O script marca a coluna "homie_enviado_em" para não reenviar. Linhas sem consentimento não são enviadas
 * (a Homie recusa: LGPD e opt-in de WhatsApp exigem aceite explícito que nomeie a Homie).
 */
const COLUNA_MARCA = "homie_enviado_em";
// Colunas pessoais e de controle: vão no topo do envio, fora das respostas clínicas.
const PESSOAIS = ["quiz_completed_at", "updated_at", "lead_id", "email", "phone", "name", "cpf", "quiz_entry_id",
  "q_email", "q_phone", "q_br_lead_error", "q_br_lead_saving", "q_br_lead_id", "q_teste_claude"];

function enviarNovas() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty("HOMIE_URL"), segredo = props.getProperty("HOMIE_SEGREDO");
  if (!url || !segredo) throw new Error("Configure HOMIE_URL e HOMIE_SEGREDO nas propriedades do script.");
  const aba = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  const dados = aba.getDataRange().getValues();
  const cab = dados[0].map(String);
  let iMarca = cab.indexOf(COLUNA_MARCA);
  if (iMarca < 0) { iMarca = cab.length; aba.getRange(1, iMarca + 1).setValue(COLUNA_MARCA); }
  for (let l = 1; l < dados.length; l++) {
    const linha = dados[l];
    if (linha[iMarca]) continue;
    const reg = {};
    cab.forEach((c, i) => { if (c && c !== COLUNA_MARCA) reg[c] = linha[i] instanceof Date ? linha[i].toISOString() : linha[i]; });
    if (!reg.lead_id || !reg.quiz_completed_at) continue; // quiz incompleto
    const consent = {
      lgpd_dados_saude: verdadeiro(reg.consent_lgpd_saude), comunicacao_whatsapp: verdadeiro(reg.consent_whatsapp),
      telessaude: verdadeiro(reg.consent_telessaude), uso_ia: verdadeiro(reg.consent_ia),
      versao_termos: reg.consent_versao || "", aceito_em: reg.consent_aceito_em || reg.quiz_completed_at, ip: reg.consent_ip || "",
    };
    if (!consent.lgpd_dados_saude || !consent.comunicacao_whatsapp) { aba.getRange(l + 1, iMarca + 1).setValue("sem consentimento"); continue; }
    const respostas = {};
    Object.keys(reg).forEach((c) => { if (PESSOAIS.indexOf(c) < 0 && c.indexOf("consent_") !== 0) respostas[c] = reg[c]; });
    const corpo = JSON.stringify({ lead_id: reg.lead_id, telefone: telefone(reg.phone || reg.q_phone), nome: reg.name, email: reg.email || reg.q_email,
      cpf: String(reg.cpf || ""), consentimentos: consent, respostas: respostas });
    const assinatura = Utilities.computeHmacSha256Signature(corpo, segredo).map((b) => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");
    const r = UrlFetchApp.fetch(url, { method: "post", contentType: "application/json", payload: corpo, headers: { "x-homie-signature": assinatura }, muteHttpExceptions: true });
    aba.getRange(l + 1, iMarca + 1).setValue(r.getResponseCode() < 300 ? new Date() : "erro " + r.getResponseCode() + ": " + r.getContentText().slice(0, 120));
  }
}
function verdadeiro(v) { return v === true || /^(true|sim|yes|1|aceito)$/i.test(String(v || "")); }
/** Telefone brasileiro → formato do WhatsApp (55 + DDD + número). Celular com 8 dígitos ganha o 9 na frente. */
function telefone(v) {
  let d = String(v || "").replace(/\D/g, "");
  if (d.indexOf("55") === 0 && d.length >= 12) d = d.slice(2);
  if (d.length === 10 && /[6-9]/.test(d.charAt(2))) d = d.slice(0, 2) + "9" + d.slice(2);
  return "55" + d;
}
