/**
 * Receita: dados obrigatórios do paciente, catálogo de apresentações por degrau e "pacote de prescrição"
 * para emissão em plataforma integrada ao SNCR (Memed/Mevo). A plataforma NÃO emite a receita: prepara, confere e registra o retorno.
 *
 * Referências: RDC 973/2025 + IN 360/2025 (GLP-1: receita retida, validade de 90 dias); RDC 1.000/2025 (CPF obrigatório;
 * numeração SNCR obrigatória nas receitas RET eletrônicas a partir de 04/03/2027, conforme prorrogação de 29/10/2026).
 * As apresentações abaixo seguem as bulas de referência e PRECISAM ser conferidas pela direção técnica antes do uso.
 */
import { MARCA } from "./marca.ts";

// ---------- Validação de dados ----------
export function validarCPF(v: string): string | null {
  const d = (v ?? "").replace(/\D/g, "");
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return null;
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  if (dv(9) !== Number(d[9]) || dv(10) !== Number(d[10])) return null;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

/** "19/12/1990" ou "19121990" → "1990-12-19"; exige 18 a 110 anos. */
export function normalizarNascimento(v: string, hoje = new Date()): string | null {
  const m = (v ?? "").trim().match(/^(\d{1,2})[\/\.\- ]?(\d{1,2})[\/\.\- ]?(\d{4})$/);
  if (!m) return null;
  const [dd, mm, aaaa] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(aaaa, mm - 1, dd));
  if (dt.getUTCDate() !== dd || dt.getUTCMonth() !== mm - 1) return null;
  const idade = (hoje.getTime() - dt.getTime()) / (365.25 * 86400000);
  if (idade < 18 || idade > 110) return null;
  return dt.toISOString().slice(0, 10);
}

export const normalizarCEP = (v: string) => { const d = (v ?? "").replace(/\D/g, ""); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : null; };

export interface Endereco { cep: string; logradouro: string; bairro: string; cidade: string; uf: string }
/** Consulta o ViaCEP (público). Devolve null se não achar ou se o serviço falhar — o fluxo então pede o endereço por extenso. */
export async function buscarCEP(cep: string): Promise<Endereco | null> {
  const c = normalizarCEP(cep); if (!c) return null;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    const r = await fetch(`https://viacep.com.br/ws/${c.replace("-", "")}/json/`, { signal: ctl.signal }); clearTimeout(t);
    const j = await r.json();
    if (!r.ok || j.erro || !j.localidade) return null;
    return { cep: c, logradouro: j.logradouro ?? "", bairro: j.bairro ?? "", cidade: j.localidade, uf: j.uf };
  } catch { return null; }
}

export type Tabagismo = "nunca" | "ex" | "atual";
export interface DadosReceita { nome?: string | null; cpf?: string | null; data_nascimento?: string | null; sexo?: string | null; wa_id?: string | null; email?: string | null;
  cep?: string | null; logradouro?: string | null; numero?: string | null; complemento?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null; tabagismo?: Tabagismo | null }

/** Campos que faltam para emitir (Memed exige nome + CPF; Mevo exige também nascimento e endereço completo). */
export function faltantes(p: DadosReceita): { campo: string; rotulo: string; obrigatorio_em: string }[] {
  const f: { campo: string; rotulo: string; obrigatorio_em: string }[] = [];
  const add = (campo: string, rotulo: string, onde: string) => f.push({ campo, rotulo, obrigatorio_em: onde });
  if (!p.nome || p.nome.trim().split(/\s+/).length < 2) add("nome", "Nome completo", "Memed e Mevo");
  if (!p.cpf || !validarCPF(p.cpf)) add("cpf", "CPF", "Memed e Mevo (RDC 1.000/2025)");
  if (!p.data_nascimento) add("data_nascimento", "Data de nascimento", "Memed e Mevo");
  if (!p.sexo) add("sexo", "Sexo", "Memed e Mevo");
  if (!p.cep || !p.logradouro || !p.numero || !p.bairro || !p.cidade || !p.uf) add("endereco", "Endereço completo (CEP, rua, número, bairro, cidade, UF)", "Memed, Mevo e entrega");
  if (!p.tabagismo) add("tabagismo", "Tabagismo", "dados clínicos (Mevo) e avaliação de risco");
  return f;
}

// ---------- Catálogo de apresentações (conferir bula vigente antes do uso) ----------
export type IndicacaoBula = "obesidade" | "dm2";
export interface Apresentacao {
  forma?: string; concentracao?: string; unidade_qtd?: string;
  id: string; farmaco: "semaglutida_2_4" | "semaglutida_dm2" | "tirzepatida" | "liraglutida_3"; marcas: string[]; descricao: string; termo_busca: string;
  doses_permitidas_mg: number[];  // doses que a caneta consegue aplicar
  conteudo_mg: number;            // total de fármaco na caneta
  frequencia: "semanal" | "diaria"; indicacao_bula: IndicacaoBula; conferir: string;
}
export const APRESENTACOES: Apresentacao[] = [
  // Semaglutida 2,4 mg — indicação em bula para obesidade (Wegovy). Uma caneta por concentração, 4 aplicações.
  { id: "wegovy_0_25", farmaco: "semaglutida_2_4", marcas: ["Wegovy"], descricao: "Wegovy 0,25 mg/dose 0,68 mg/mL, caneta 1,5 mL (4 doses)", termo_busca: "Wegovy 0,25", doses_permitidas_mg: [0.25], conteudo_mg: 1, frequencia: "semanal", indicacao_bula: "obesidade", conferir: "bula Wegovy" },
  { id: "wegovy_0_5", farmaco: "semaglutida_2_4", marcas: ["Wegovy"], descricao: "Wegovy 0,5 mg/dose 1,34 mg/mL, caneta 1,5 mL (4 doses)", termo_busca: "Wegovy 0,5", doses_permitidas_mg: [0.5], conteudo_mg: 2, frequencia: "semanal", indicacao_bula: "obesidade", conferir: "bula Wegovy" },
  { id: "wegovy_1", farmaco: "semaglutida_2_4", marcas: ["Wegovy"], descricao: "Wegovy 1 mg/dose 1,34 mg/mL, caneta 3 mL (4 doses)", termo_busca: "Wegovy 1mg", doses_permitidas_mg: [1], conteudo_mg: 4, frequencia: "semanal", indicacao_bula: "obesidade", conferir: "bula Wegovy" },
  { id: "wegovy_1_7", farmaco: "semaglutida_2_4", marcas: ["Wegovy"], descricao: "Wegovy 1,7 mg/dose 2,27 mg/mL, caneta 3 mL (4 doses)", termo_busca: "Wegovy 1,7", doses_permitidas_mg: [1.7], conteudo_mg: 6.8, frequencia: "semanal", indicacao_bula: "obesidade", conferir: "bula Wegovy" },
  { id: "wegovy_2_4", farmaco: "semaglutida_2_4", marcas: ["Wegovy"], descricao: "Wegovy 2,4 mg/dose 3,2 mg/mL, caneta 3 mL (4 doses)", termo_busca: "Wegovy 2,4", doses_permitidas_mg: [2.4], conteudo_mg: 9.6, frequencia: "semanal", indicacao_bula: "obesidade", conferir: "bula Wegovy" },
  // Tirzepatida — uma caneta por dose, 4 aplicações (conferir apresentação comercializada no Brasil).
  ...[2.5, 5, 7.5, 10, 12.5, 15].map((mg) => ({ id: `mounjaro_${String(mg).replace(".", "_")}`, farmaco: "tirzepatida" as const, marcas: ["Mounjaro"], descricao: `Mounjaro ${String(mg).replace(".", ",")} mg, caneta KwikPen (4 doses)`, termo_busca: `Mounjaro ${String(mg).replace(".", ",")}`, doses_permitidas_mg: [mg], conteudo_mg: mg * 4, frequencia: "semanal" as const, indicacao_bula: "obesidade" as const, conferir: "bula Mounjaro (apresentação e volume no Brasil)" })),
  // Liraglutida 3 mg — caneta multidose 6 mg/mL × 3 mL = 18 mg, dose diária ajustável.
  { id: "liraglutida_3", farmaco: "liraglutida_3", marcas: ["Saxenda", "genéricos"], descricao: "Liraglutida 6 mg/mL, caneta 3 mL (18 mg)", termo_busca: "Liraglutida 6mg/mL", doses_permitidas_mg: [0.6, 1.2, 1.8, 2.4, 3], conteudo_mg: 18, frequencia: "diaria", indicacao_bula: "obesidade", conferir: "bula Saxenda / genérico dispensado" },
  // Semaglutida 1,34 mg/mL (Ozempic e similares/genéricos) — bula de DM2; para obesidade é fora da indicação em bula.
  { id: "sema_dm2_0_25_0_5", farmaco: "semaglutida_dm2", marcas: ["Ozempic", "Ozivy", "Owozy", "Extensior", "Semaclique", "Semavy"], descricao: "Semaglutida 1,34 mg/mL 0,25 mg/0,5 mg, caneta 1,5 mL", termo_busca: "0,25mg/0,5mg 1,34mg/mL", doses_permitidas_mg: [0.25, 0.5], conteudo_mg: 2, frequencia: "semanal", indicacao_bula: "dm2", conferir: "bula do produto: doses por caneta" },
  { id: "sema_dm2_1", farmaco: "semaglutida_dm2", marcas: ["Ozempic", "Ozivy", "Owozy", "Extensior", "Semavy"], descricao: "Semaglutida 1,34 mg/mL 1 mg, caneta 3 mL", termo_busca: "1mg 1,34mg/mL", doses_permitidas_mg: [1], conteudo_mg: 4, frequencia: "semanal", indicacao_bula: "dm2", conferir: "bula do produto: caneta de dose fixa de 1 mg" },
];

export interface Politica { permitir_fora_bula: boolean; permitir_substituicao: boolean }
// Campos livres da plataforma do CFM: forma farmacêutica, dosagem/concentração e unidade de quantidade
for (const a of APRESENTACOES) {
  a.forma = "Solução injetável (caneta preenchida)";
  a.unidade_qtd = "caneta";
  const m = a.descricao.match(/([\d,]+ mg(?:\/dose)?(?: [\d,]+ mg\/mL)?|[\d,]+ mg\/mL)/);
  a.concentracao = a.id.startsWith("mounjaro") ? `${a.descricao.match(/[\d,]+ mg/)![0]}/dose` : m ? m[1] : a.descricao;
}
const CONC_FIXA: Record<string, string> = { liraglutida_3: "6 mg/mL", sema_dm2_0_25_0_5: "1,34 mg/mL (0,25 mg ou 0,5 mg por dose)", sema_dm2_1: "1,34 mg/mL (1 mg/dose)" };
for (const a of APRESENTACOES) if (CONC_FIXA[a.id]) a.concentracao = CONC_FIXA[a.id];

export const POLITICA_PADRAO: Politica = { permitir_fora_bula: false, permitir_substituicao: true }; // direção técnica define

export interface ItemReceita {
  apresentacao: Apresentacao; dose_mg: number; semanas: number;
  posologia: string; quantidade: number; quantidade_texto: string; observacao: string;
  bloqueios: string[]; alertas: string[];
}
const fmt = (n: number) => String(n).replace(".", ",");

/** Sugere a apresentação certa para a dose (sem escolher marca). */
export function apresentacaoPara(farmaco: string, dose_mg: number): Apresentacao | null {
  return APRESENTACOES.find((a) => a.farmaco === farmaco && a.doses_permitidas_mg.includes(dose_mg)) ?? null;
}

/** Monta o item da receita e aponta bloqueios (combinação insegura) e alertas. */
export function montarItem(apresentacaoId: string, dose_mg: number, semanas: number, politica: Politica = POLITICA_PADRAO): ItemReceita {
  const a = APRESENTACOES.find((x) => x.id === apresentacaoId);
  if (!a) throw new Error("apresentação desconhecida");
  const bloqueios: string[] = [], alertas: string[] = [];
  if (!a.doses_permitidas_mg.includes(dose_mg)) {
    const certa = apresentacaoPara(a.farmaco, dose_mg);
    bloqueios.push(`Esta caneta não aplica ${fmt(dose_mg)} mg (aplica ${a.doses_permitidas_mg.map(fmt).join(" ou ")} mg).${certa ? ` Use: ${certa.descricao}.` : ""}`);
  }
  if (a.indicacao_bula !== "obesidade") {
    (politica.permitir_fora_bula ? alertas : bloqueios).push("Apresentação com indicação em bula para diabetes tipo 2: uso para obesidade é fora da bula" + (politica.permitir_fora_bula ? " (permitido pela política, registrar justificativa)." : " — bloqueado pela política da direção técnica."));
  }
  if (![4, 8, 12].includes(semanas)) alertas.push("Período fora do padrão (4, 8 ou 12 semanas).");
  if (semanas > 12) bloqueios.push("A receita de GLP-1 vale 90 dias: não prescrever mais de 12 semanas.");
  const aplicacoes = a.frequencia === "semanal" ? semanas : semanas * 7;
  const quantidade = Math.max(1, Math.ceil((aplicacoes * dose_mg) / a.conteudo_mg - 1e-9));
  const unid = quantidade === 1 ? "caneta" : "canetas";
  const posologia = a.frequencia === "semanal"
    ? `Aplicar ${fmt(dose_mg)} mg por via subcutânea (abdome, coxa ou parte superior do braço), 1 vez por semana, sempre no mesmo dia da semana, por ${semanas} semanas.`
    : `Aplicar ${fmt(dose_mg)} mg por via subcutânea (abdome, coxa ou parte superior do braço), 1 vez ao dia, por ${semanas} semanas.`;
  const observacao = politica.permitir_substituicao ? "" : "Não autorizo substituição dos itens prescritos.";
  if (a.conferir) alertas.push(`Conferir: ${a.conferir}.`);
  return { apresentacao: a, dose_mg, semanas, posologia, quantidade, quantidade_texto: `${quantidade} ${unid} (${a.descricao})`, observacao, bloqueios, alertas };
}

/** Texto do pacote na ordem de preenchimento de cada plataforma. */
export function pacote(p: DadosReceita, item: ItemReceita, plataforma: "memed" | "mevo" | "cfm") {
  const nasc = p.data_nascimento ? p.data_nascimento.split("-").reverse().join("/") : "";
  const cel = p.wa_id ? `(${p.wa_id.slice(2, 4)}) ${p.wa_id.slice(4, -4)}-${p.wa_id.slice(-4)}` : "";
  const sexo = p.sexo === "F" ? "Feminino" : p.sexo === "M" ? "Masculino" : "";
  const comum = [
    { rotulo: "Item (buscar por)", valor: item.apresentacao.termo_busca },
    { rotulo: "Apresentação esperada", valor: item.apresentacao.descricao },
    { rotulo: "Posologia", valor: item.posologia },
    { rotulo: "Quantidade", valor: item.quantidade_texto },
    ...(item.observacao ? [{ rotulo: "Observação", valor: item.observacao }] : []),
  ];
  if (plataforma === "cfm") {
    const a = item.apresentacao;
    return [{ rotulo: "Paciente: CPF", valor: p.cpf ?? "" }, { rotulo: "Paciente: nome completo", valor: p.nome ?? "" }, { rotulo: "Paciente: sexo", valor: sexo }, { rotulo: "Paciente: nascimento", valor: nasc },
      { rotulo: "Paciente: e-mail", valor: p.email ?? "" }, { rotulo: "Paciente: telefone principal", valor: cel }, { rotulo: "Endereço: CEP", valor: p.cep ?? "" }, { rotulo: "Endereço: logradouro", valor: p.logradouro ?? "" },
      { rotulo: "Endereço: número", valor: p.numero ?? "" }, { rotulo: "Endereço: UF", valor: p.uf ?? "" }, { rotulo: "Endereço: complemento", valor: p.complemento ?? "" }, { rotulo: "Endereço: bairro", valor: p.bairro ?? "" }, { rotulo: "Endereço: cidade", valor: p.cidade ?? "" },
      { rotulo: "Receita: tipo", valor: "Receita Sujeita à Retenção (RET)" }, { rotulo: "Nome do medicamento ou substância", valor: `${a.marcas[0]} (${a.farmaco.startsWith("semaglutida") ? "semaglutida" : a.farmaco === "tirzepatida" ? "tirzepatida" : "liraglutida"})` },
      { rotulo: "Forma farmacêutica", valor: a.forma ?? "" }, { rotulo: "Dosagem/Concentração", valor: a.concentracao ?? "" }, { rotulo: "Quantidade", valor: `${item.quantidade} ${item.quantidade === 1 ? a.unidade_qtd : a.unidade_qtd + "s"}` },
      { rotulo: "Administração e posologia", valor: item.posologia + (item.observacao ? " " + item.observacao : "") }, { rotulo: "Local de atendimento", valor: `${MARCA.nome} · CNES ${MARCA.cnes} · ${MARCA.endereco} · ${MARCA.telefone}` }, { rotulo: "Assinatura", valor: "Salvar e Assinar (certificado ICP-Brasil)" }];
  }
  return plataforma === "memed"
    ? [{ rotulo: "Nome do paciente", valor: p.nome ?? "" }, { rotulo: "CPF", valor: p.cpf ?? "" }, ...comum,
      // painel "Dados obrigatórios" do Memed, na ordem da tela
      { rotulo: "Obrigatórios: data de nascimento", valor: nasc }, { rotulo: "Obrigatórios: sexo", valor: sexo }, { rotulo: "Obrigatórios: CEP", valor: p.cep ?? "" },
      { rotulo: "Obrigatórios: logradouro", valor: p.logradouro ?? "" }, { rotulo: "Obrigatórios: número", valor: p.numero ?? "" }, { rotulo: "Obrigatórios: complemento", valor: p.complemento ?? "" },
      { rotulo: "Obrigatórios: bairro", valor: p.bairro ?? "" }, { rotulo: "Obrigatórios: estado", valor: p.uf ?? "" }, { rotulo: "Obrigatórios: cidade", valor: p.cidade ?? "" }, { rotulo: "Assinatura digital", valor: "LIGADA (ICP-Brasil)" }, { rotulo: "Envio", valor: "Copiar link → enviar pelo WhatsApp da Bolt" }, { rotulo: "Celular", valor: cel }]
    : [{ rotulo: "CPF", valor: p.cpf ?? "" }, { rotulo: "Data de nascimento", valor: nasc }, { rotulo: "Nome completo", valor: p.nome ?? "" }, { rotulo: "Sexo", valor: sexo }, { rotulo: "Celular", valor: cel },
      { rotulo: "E-mail", valor: p.email ?? "" }, { rotulo: "CEP", valor: p.cep ?? "" }, { rotulo: "Endereço", valor: p.logradouro ?? "" }, { rotulo: "Número", valor: p.numero ?? "" }, { rotulo: "Complemento", valor: p.complemento ?? "" },
      { rotulo: "Bairro", valor: p.bairro ?? "" }, { rotulo: "Cidade", valor: p.cidade ?? "" }, { rotulo: "UF", valor: p.uf ?? "" },
      { rotulo: "Fumante", valor: p.tabagismo === "atual" ? "Sim" : p.tabagismo ? "Não" : "" }, ...comum, { rotulo: "Assinatura", valor: "Certificado A1/A3 (ICP-Brasil)" }];
}

/** Número SNCR no formato visto nas plataformas (ex.: 2611.7-35.017374001). */
export const validarSNCR = (v: string) => /^\d{4}\.\d-\d{2}\.\d{9}$/.test((v ?? "").trim());
