/**
 * Banco em memória que responde como o PostgREST do Supabase. Permite rodar o código de produção da conversa
 * (supabase-js + WhatsApp simulado) sem rede: troca o fetch global e grava tudo em tabelas JS.
 * Suporta o que o canal usa: select/insert/update/upsert/delete, eq, neq, in, is, not.is, gte, lte, gt, lt,
 * like/ilike, cs, order, limit, count exato, single/maybeSingle. Recurso embutido (ex.: parceiros(nome)) vira null.
 */
type Linha = Record<string, unknown>;
export const tabelas: Record<string, Linha[]> = {};
export const naoSuportado: string[] = [];

const PADROES: Record<string, () => Linha> = {
  pacientes: () => ({ etapa: "novo", teste: false, optout_proativo: false, faixa_flexibilizada: false }),
  conversas: () => ({ estado: "inicio", modo: "bot", contexto: {}, sem_ia: false }),
  respostas_questionario: () => ({ status: "em_andamento", iniciado_em: new Date().toISOString(), respostas: {} }),
  tarefas: () => ({ status: "aberta", prioridade: "normal" }),
  seguimentos: () => ({ status: "agendado" }),
  arquivos: () => ({ excluido_em: null, metadados: {} }),
};
const UNICOS: Record<string, string[][]> = { mensagens: [["wa_message_id"]], questionarios: [["id", "versao"]], conversas: [["paciente_id"]], pacientes: [["wa_id"]] };

const agora = () => new Date().toISOString();
function novaLinha(t: string, v: Linha): Linha {
  return { id: crypto.randomUUID(), created_at: agora(), ...(PADROES[t]?.() ?? {}), ...v };
}
function casa(l: Linha, k: string, expr: string): boolean {
  const v = l[k];
  const neg = expr.startsWith("not.");
  const e = neg ? expr.slice(4) : expr;
  const i = e.indexOf("."), op = e.slice(0, i), arg = e.slice(i + 1);
  const s = (x: unknown) => (x === null || x === undefined ? "null" : typeof x === "object" ? JSON.stringify(x) : String(x));
  let r: boolean;
  switch (op) {
    case "eq": r = s(v) === arg; break;
    case "neq": r = s(v) !== arg; break;
    case "is": r = arg === "null" ? v === null || v === undefined : s(v) === arg; break;
    case "in": { const lista = arg.replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")); r = lista.includes(s(v)); break; }
    case "gte": r = v != null && (typeof v === "number" ? v >= Number(arg) : s(v) >= arg); break;
    case "lte": r = v != null && (typeof v === "number" ? v <= Number(arg) : s(v) <= arg); break;
    case "gt": r = v != null && (typeof v === "number" ? v > Number(arg) : s(v) > arg); break;
    case "lt": r = v != null && (typeof v === "number" ? v < Number(arg) : s(v) < arg); break;
    case "like": case "ilike": { const re = new RegExp("^" + arg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[*%]/g, ".*") + "$", op === "ilike" ? "i" : ""); r = re.test(s(v)); break; }
    case "cs": { try { const alvo = JSON.parse(arg.startsWith("{") && !arg.includes(":") ? "[" + arg.slice(1, -1).split(",").map((x) => JSON.stringify(x)).join(",") + "]" : arg);
      r = Array.isArray(alvo) ? Array.isArray(v) && alvo.every((x) => (v as unknown[]).includes(x)) : !!v && Object.entries(alvo).every(([kk, vv]) => (v as Linha)[kk] === vv); } catch { r = false; } break; }
    default: naoSuportado.push(`${k}=${expr}`); r = true;
  }
  return neg ? !r : r;
}
function projetar(l: Linha, select: string | null): Linha {
  if (!select || select === "*") return structuredClone(l);
  const o: Linha = {};
  // separa por vírgula fora de parênteses
  let prof = 0, atual = ""; const partes: string[] = [];
  for (const ch of select) { if (ch === "(") prof++; if (ch === ")") prof--; if (ch === "," && prof === 0) { partes.push(atual); atual = ""; } else atual += ch; }
  if (atual) partes.push(atual);
  for (let p of partes) {
    p = p.trim(); if (!p) continue;
    if (p === "*") { Object.assign(o, structuredClone(l)); continue; }
    if (p.includes("(")) { const nome = p.split("(")[0].split(":")[0]; o[nome] = null; continue; }
    const [alias, col] = p.includes(":") ? p.split(":") : [p, p];
    o[alias] = structuredClone(l[col]);
  }
  return o;
}
function filtrar(t: string, params: URLSearchParams): Linha[] {
  const reserv = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
  let ls = tabelas[t] ?? [];
  for (const [k, v] of params) if (!reserv.has(k)) ls = ls.filter((l) => casa(l, k, v));
  return ls;
}
function ordenar(ls: Linha[], order: string | null) {
  if (!order) return ls;
  const crit = order.split(",").map((o) => { const [c, dir, nulls] = o.split("."); return { c, desc: dir === "desc", nf: nulls === "nullsfirst" }; });
  return [...ls].sort((a, b) => { for (const { c, desc, nf } of crit) { const x = a[c], y = b[c]; if (x == y) continue; if (x == null) return nf ? -1 : 1; if (y == null) return nf ? 1 : -1; const r = x < y ? -1 : 1; return desc ? -r : r; } return 0; });
}
const resp = (corpo: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(corpo === undefined ? null : JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json", ...extra } });

export function instalar(base = "http://banco.simulado") {
  Deno.env.set("SUPABASE_URL", base); Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "chave-simulada");
  const original = globalThis.fetch;
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (!url.href.startsWith(base)) {
      // nada sai para a internet no simulador (WhatsApp, IA, CEP): falha como sem rede
      throw new TypeError("sem rede no simulador: " + url.host);
    }
    if (url.pathname.startsWith("/storage/")) return resp({ Key: "simulado" });
    const m = url.pathname.match(/\/rest\/v1\/([a-z_]+)/); if (!m) return resp({ message: "rota" }, 404);
    const t = m[1]; tabelas[t] ??= [];
    const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const metodo = (init?.method ?? "GET").toUpperCase(), prefer = h.get("Prefer") ?? "", objeto = (h.get("Accept") ?? "").includes("vnd.pgrst.object");
    const p = url.searchParams, select = p.get("select");
    const corpo = init?.body ? JSON.parse(String(init.body)) : undefined;
    const devolver = (ls: Linha[], status = 200) => {
      const out = ls.map((l) => projetar(l, select));
      const extra: Record<string, string> = prefer.includes("count=exact") ? { "Content-Range": `0-${Math.max(0, out.length - 1)}/${out.length}` } : {};
      if (metodo === "HEAD") return new Response(null, { status, headers: extra });
      if (objeto) { if (out.length !== 1) return resp({ code: "PGRST116", message: `${out.length} linhas`, details: "", hint: "" }, 406); return resp(out[0], status, extra); }
      if (metodo !== "GET" && !prefer.includes("return=representation")) return new Response(null, { status: status === 200 ? 204 : status, headers: extra });
      return resp(out, status, extra);
    };
    if (metodo === "GET" || metodo === "HEAD") {
      let ls = ordenar(filtrar(t, p), p.get("order"));
      const total = ls.length, off = Number(p.get("offset") ?? 0);
      if (p.get("limit")) ls = ls.slice(off, off + Number(p.get("limit")));
      const r = devolver(ls);
      if (prefer.includes("count=exact")) r.headers.set("Content-Range", `0-${Math.max(0, ls.length - 1)}/${total}`);
      return r;
    }
    if (metodo === "POST") {
      const itens: Linha[] = Array.isArray(corpo) ? corpo : [corpo];
      const merge = prefer.includes("resolution=merge-duplicates"), ignora = prefer.includes("resolution=ignore-duplicates");
      const chave = p.get("on_conflict")?.split(",") ?? UNICOS[t]?.[0] ?? ["id"];
      const feitos: Linha[] = [];
      for (const v of itens) {
        const ja = tabelas[t].find((l) => (UNICOS[t] ?? [["id"]]).concat([chave]).some((k) => k.every((c) => v[c] !== undefined && v[c] !== null && l[c] === v[c])));
        if (ja) {
          if (merge) { Object.assign(ja, v); feitos.push(ja); continue; }
          if (ignora) continue;
          return resp({ code: "23505", message: `duplicate key value violates unique constraint (${t})`, details: "", hint: "" }, 409);
        }
        const nova = novaLinha(t, v); tabelas[t].push(nova); feitos.push(nova);
      }
      return devolver(feitos, 201);
    }
    if (metodo === "PATCH") { const ls = filtrar(t, p); for (const l of ls) Object.assign(l, structuredClone(corpo)); return devolver(ls); }
    if (metodo === "DELETE") { const ls = filtrar(t, p); tabelas[t] = tabelas[t].filter((l) => !ls.includes(l)); return devolver(ls); }
    return resp({ message: "método" }, 405);
  };
  return () => { globalThis.fetch = original; };
}
export function limpar() { for (const k of Object.keys(tabelas)) delete tabelas[k]; naoSuportado.length = 0; }
