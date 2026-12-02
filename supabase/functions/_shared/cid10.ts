// CID-10 oficial (DATASUS, revisão 2008) para busca e validação. Tipo: 0 = categoria sem subcategorias, 1 = categoria com subcategorias, 2 = subcategoria.
import dados from "./cid10.json" with { type: "json" };

export interface Cid { codigo: string; descricao: string; tipo: number; sexo: string }
const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const LISTA: Cid[] = (dados.linhas as [string, string, number, string][]).map(([codigo, descricao, tipo, sexo]) => ({ codigo, descricao, tipo, sexo }));
const POR_CODIGO = new Map(LISTA.map((c) => [c.codigo, c]));
const BUSCA = LISTA.map((c) => semAcento(`${c.codigo} ${c.codigo.replace(".", "")} ${c.descricao}`));
export const FONTE_CID = dados.fonte as string;

/** Aceita "E66.0", "e660", "E66,0" ou " E66 " e devolve o código no formato oficial, ou null se não existir. */
export function normalizarCid(entrada: string): string | null {
  const t = String(entrada ?? "").trim().toUpperCase().replace(",", ".").replace(/\s+/g, "");
  if (!t) return null;
  const m = t.match(/^([A-Z]\d{2})\.?(\d)?$/);
  if (!m) return null;
  const c = m[2] ? `${m[1]}.${m[2]}` : m[1];
  return POR_CODIGO.has(c) ? c : null;
}
export const acharCid = (codigo: string) => { const c = normalizarCid(codigo); return c ? POR_CODIGO.get(c)! : null; };

/** Busca por código (prefixo) ou por palavras da descrição, sem acento; código exato e prefixo vêm primeiro. */
export function buscarCid(q: string, limite = 20): Cid[] {
  const t = semAcento(String(q ?? "").trim()); if (t.length < 2) return [];
  const cod = t.toUpperCase().replace(",", ".").replace(/\s+/g, "");
  const palavras = t.split(/\s+/).filter(Boolean);
  const res: { c: Cid; p: number }[] = [];
  for (let i = 0; i < LISTA.length; i++) {
    const c = LISTA[i];
    let p = -1;
    if (c.codigo === cod || c.codigo.replace(".", "") === cod) p = 0;
    else if (/^[A-Z]\d/.test(cod) && (c.codigo.startsWith(cod) || c.codigo.replace(".", "").startsWith(cod))) p = 1;
    else if (palavras.every((w) => BUSCA[i].includes(w))) p = semAcento(c.descricao).startsWith(palavras[0]) ? 2 : 3;
    if (p >= 0) res.push({ c, p });
  }
  return res.sort((a, b) => a.p - b.p || a.c.tipo % 2 - b.c.tipo % 2 || a.c.codigo.localeCompare(b.c.codigo)).slice(0, limite).map((x) => x.c);
}
