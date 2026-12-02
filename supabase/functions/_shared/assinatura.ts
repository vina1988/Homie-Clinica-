/**
 * Assinatura digital ICP-Brasil do registro de atendimento (PDF assinado com o certificado A1 do profissional).
 * Res. CFM 2.299/2021 art. 4º: documentos médicos eletrônicos com assinatura digital ICP-Brasil, verificável no validador do ITI.
 * A senha do certificado chega a cada assinatura e nunca é gravada (nem em log).
 */
import forge from "npm:node-forge@1.3.1";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "npm:pdf-lib@1.17.1";
import { pdflibAddPlaceholder } from "npm:@signpdf/placeholder-pdf-lib@3.2.4";
import * as sp from "npm:@signpdf/signpdf@3.2.4";
import { P12Signer } from "npm:@signpdf/signer-p12@3.2.4";
import { Buffer } from "node:buffer";

// deno-lint-ignore no-explicit-any
const signpdf: any = (sp as any).default?.sign ? (sp as any).default : (sp as any).default?.default ?? sp;

export interface MetaCertificado { titular: string; cpf_mascarado: string | null; emissor: string; serial: string; icp_brasil: boolean; valido_de: string; valido_ate: string }

const b64 = (u8: Uint8Array) => Buffer.from(u8).toString("base64");
export const deB64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

/** Abre o .pfx com a senha e devolve os dados do certificado. Lança "senha" se a senha estiver errada. */
export function lerCertificado(pfx: Uint8Array, senha: string): MetaCertificado {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(pfx).toString("binary")));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, senha);
  } catch (e) {
    const m = String((e as Error).message ?? e);
    // MAC não confere = senha errada. Falha ao decifrar depois do MAC ok = senha certa, cifra problemática.
    if (/MAC could not be verified/i.test(m)) throw new Error("senha");
    if (/password|decrypt/i.test(m)) throw new Error(`arquivo: senha aceita, mas a chave não abriu (${m.slice(0, 100)})`);
    throw new Error(`arquivo: ${m.slice(0, 120)}`);
  }
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []).map((b: { cert?: forge.pki.Certificate }) => b.cert!).filter(Boolean);
  const chaves = [...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []), ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? [])];
  if (!certs.length || !chaves.length) throw new Error("arquivo: o .pfx não tem certificado e chave privada");
  // Certificado do titular: o que não é emissor de nenhum outro do arquivo
  const ehEmissor = (c: forge.pki.Certificate) => certs.some((o: forge.pki.Certificate) => o !== c && o.issuer.hash === c.subject.hash);
  const cert = certs.find((c: forge.pki.Certificate) => !ehEmissor(c)) ?? certs[0];
  const cn = String(cert.subject.getField("CN")?.value ?? "");
  const [nome, cpfCn] = cn.split(":");
  const cpf = (cpfCn ?? "").replace(/\D/g, "");
  const issuerTxt = cert.issuer.attributes.map((a: { value?: unknown }) => String(a.value)).join(" ");
  return {
    titular: (nome || cn).trim(),
    cpf_mascarado: cpf.length === 11 ? `***.***.${cpf.slice(6, 9)}-${cpf.slice(9)}` : null,
    emissor: String(cert.issuer.getField("CN")?.value ?? issuerTxt).slice(0, 200),
    serial: cert.serialNumber,
    icp_brasil: /ICP-Brasil/i.test(issuerTxt),
    valido_de: cert.validity.notBefore.toISOString(),
    valido_ate: cert.validity.notAfter.toISOString(),
  };
}

// ---------- PDF do registro ----------
export interface DadosRegistro {
  clinica: string; endereco?: string;
  paciente: { nome: string; nascimento?: string | null; cpf_mascarado?: string | null };
  profissional: { nome: string; conselho?: string | null; registro?: string | null; uf?: string | null };
  inicio?: string | null; fim: string; agendado_para?: string | null; tecnologia?: string | null; modalidade: string;
  campos: { rotulo: string; texto?: string | null }[];
  id: string;
  titulo?: string;          // padrão: registro de atendimento
  cabecalho?: string[];     // substitui as linhas de modalidade e horário (ex.: carta de encaminhamento)
  rodape_assinatura?: string;
}
// Helvetica padrão usa WinAnsi: troca o que ele não desenha
const limpar = (t: string) => t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[≥]/g, ">=").replace(/[≤]/g, "<=").replace(/[^\x09\x0A\x0D\x20-\x7E -ÿ–—•€]/g, "");
const dataHora = (iso?: string | null) => iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "—";

export async function gerarPdfRegistro(d: DadosRegistro): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${d.titulo ?? "Registro de atendimento"} ${d.id.slice(0, 8)}`); pdf.setAuthor(d.profissional.nome); pdf.setCreator(d.clinica); pdf.setProducer(d.clinica);
  const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold);
  const NAVY = rgb(0, 0.18, 0.31), CINZA = rgb(0.37, 0.42, 0.47), M = 50, W = 595 - 2 * M;
  let page: PDFPage = pdf.addPage([595, 842]), y = 842 - 50;
  const nova = () => { page = pdf.addPage([595, 842]); y = 842 - 50; };
  const linhas = (txt: string, font: PDFFont, size: number) => {
    const out: string[] = [];
    for (const par of limpar(txt).split(/\n/)) {
      let cur = "";
      for (const w of par.split(/\s+/)) { const t = cur ? cur + " " + w : w; if (font.widthOfTextAtSize(t, size) > W && cur) { out.push(cur); cur = w; } else cur = t; }
      out.push(cur);
    }
    return out;
  };
  const escrever = (txt: string, o: { font?: PDFFont; size?: number; cor?: ReturnType<typeof rgb>; gap?: number } = {}) => {
    const size = o.size ?? 10.5, font = o.font ?? f;
    for (const l of linhas(txt, font, size)) { if (y < 70) nova(); page.drawText(l, { x: M, y, size, font, color: o.cor ?? rgb(0.11, 0.15, 0.2) }); y -= size * 1.42; }
    y -= o.gap ?? 4;
  };
  // Cabeçalho
  page.drawRectangle({ x: 0, y: 842 - 64, width: 595, height: 64, color: NAVY });
  page.drawText(limpar(d.clinica), { x: M, y: 842 - 40, size: 18, font: fb, color: rgb(1, 1, 1) });
  page.drawText("CLÍNICA DIGITAL", { x: M + fb.widthOfTextAtSize(limpar(d.clinica), 18) + 8, y: 842 - 39, size: 8.5, font: fb, color: rgb(0.84, 0.71, 0.15) });
  y = 842 - 92;
  escrever(d.titulo ?? "Registro de atendimento por telemedicina", { font: fb, size: 14, cor: NAVY, gap: 8 });
  const prof = `${d.profissional.nome}${d.profissional.registro ? ` — ${d.profissional.conselho ?? "CRM"} ${d.profissional.registro}${d.profissional.uf ? "-" + d.profissional.uf : ""}` : ""}`;
  escrever(`Paciente: ${d.paciente.nome}${d.paciente.nascimento ? ` · nascimento ${new Date(d.paciente.nascimento + "T12:00:00").toLocaleDateString("pt-BR")}` : ""}${d.paciente.cpf_mascarado ? ` · CPF ${d.paciente.cpf_mascarado}` : ""}`, { gap: 1 });
  escrever(`Profissional: ${prof}`, { gap: 1 });
  if (d.cabecalho) { for (const l of d.cabecalho) escrever(l, { gap: 1 }); y -= 8; } else {
    escrever(`Modalidade: ${d.modalidade === "video" ? "teleconsulta por vídeo" : d.modalidade}${d.tecnologia ? ` · tecnologia: ${d.tecnologia}` : ""}`, { gap: 1 });
  escrever(`Agendado para: ${dataHora(d.agendado_para)} · início: ${dataHora(d.inicio)} · fim: ${dataHora(d.fim)} (horário de Brasília)`, { gap: 10, cor: CINZA, size: 9.5 });
  }
  for (const c of d.campos) {
    if (!c.texto || !String(c.texto).trim()) continue;
    if (y < 110) nova();
    escrever(c.rotulo, { font: fb, size: 10.5, cor: NAVY, gap: 1 });
    escrever(String(c.texto), { gap: 9 });
  }
  if (y < 120) nova();
  y -= 6;
  page.drawLine({ start: { x: M, y }, end: { x: 595 - M, y }, thickness: 0.6, color: rgb(0.85, 0.87, 0.9) }); y -= 16;
  if (d.rodape_assinatura) escrever(d.rodape_assinatura, { size: 8.5, cor: CINZA }); else
  escrever(`Documento assinado digitalmente por ${prof}, com certificado ICP-Brasil (MP 2.200-2/2001; Res. CFM 2.299/2021 e 2.314/2022). Verifique a assinatura em validar.iti.gov.br. Registro ${d.id}.`, { size: 8.5, cor: CINZA, gap: 2 });
  escrever(`${d.clinica}${d.endereco ? " · " + d.endereco : ""}`, { size: 8.5, cor: CINZA });
  // Rodapé com página
  const n = pdf.getPageCount();
  pdf.getPages().forEach((p, i) => p.drawText(`Página ${i + 1} de ${n}`, { x: 595 - M - 60, y: 30, size: 8, font: f, color: CINZA }));
  return pdf;
}

/** Assina o PDF (CMS destacado, SHA-256) com o .pfx e a senha. Devolve os bytes e o SHA-256 do arquivo final. */
export async function assinarPdf(pdf: PDFDocument, pfx: Uint8Array, senha: string, meta: { nome: string; local: string; motivo: string }) {
  pdflibAddPlaceholder({ pdfDoc: pdf, reason: meta.motivo, contactInfo: "", name: limpar(meta.nome), location: limpar(meta.local), signatureLength: 24000 });
  const bytes = await pdf.save({ useObjectStreams: false });
  const signer = new P12Signer(Buffer.from(pfx), { passphrase: senha });
  const out: Uint8Array = new Uint8Array(await signpdf.sign(Buffer.from(bytes), signer));
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", out.slice().buffer as ArrayBuffer))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { bytes: out, sha256: hash };
}

export const paraB64 = b64;
