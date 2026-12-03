// Cobertura de entrega do medicamento. Sem linha ativa = todo o Brasil. Linha só com UF = estado inteiro; com faixa = só aqueles CEPs.
// deno-lint-ignore no-explicit-any
type S = any;
export type Regra = { uf: string; cep_inicio: string | null; cep_fim: string | null; ativo?: boolean };

export function cobre(regras: Regra[], cep: string | null, uf: string | null): boolean {
  const ativas = regras.filter((r) => r.ativo !== false);
  if (!ativas.length) return true;
  const c = (cep ?? "").replace(/\D/g, "");
  return ativas.some((r) => r.cep_inicio && r.cep_fim ? (c.length === 8 && c >= r.cep_inicio && c <= r.cep_fim) : !!uf && r.uf === uf.toUpperCase());
}

export async function verificarCobertura(s: S, cep: string | null, uf: string | null): Promise<boolean> {
  const { data } = await s.from("cobertura_entrega").select("uf, cep_inicio, cep_fim, ativo").eq("ativo", true);
  return cobre((data ?? []) as Regra[], cep, uf);
}

export function mensagemForaCobertura(cidade: string | null, uf: string | null): string {
  const onde = cidade && uf ? `em ${cidade}/${uf}` : "na sua região";
  return `Uma informação importante antes de seguir: ainda não fazemos entrega de medicamentos ${onde}. Você pode continuar a avaliação normalmente. Se o médico indicar tratamento, você recebe a receita para comprar numa farmácia da sua cidade, e avisamos por aqui quando a entrega chegar à sua região.`;
}
