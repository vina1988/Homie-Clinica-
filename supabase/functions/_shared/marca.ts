/**
 * Identidade da clínica que opera a plataforma. Tudo o que o paciente vê sai daqui, nunca escrito no código.
 * Configurar por variáveis de ambiente (ver docs/WHATSAPP_SETUP.md). Sem configuração, o texto mostra o que falta
 * em vez de inventar um link.
 */
// deno-lint-ignore no-explicit-any
const env = (k: string): string | undefined => (globalThis as any).Deno?.env.get(k) || undefined;

export const MARCA = {
  nome: env("CLINICA_NOME") ?? "Homie",
  descricao: env("CLINICA_DESCRICAO") ??
    "clínica digital de cuidado contínuo da obesidade, com equipe médica, de enfermagem, nutrição, psicologia e educação física",
  linkTermos: env("LINK_TERMOS") ?? "https://homiesaude.healthops.com.br/privacidade.html",
  linkAvaliacao: env("LINK_AVALIACAO") ?? "https://homiesaude.healthops.com.br/avaliacao-4.html",
  diretorTecnico: env("DIRETOR_TECNICO_APRESENTACAO") ?? "Diretor técnico: [nome], CRM-[UF] [número]",
  // Emitente institucional da receita (RDC 471/2021: nome da instituição, endereço completo e telefone) e local de atendimento
  cnes: env("CLINICA_CNES") ?? "[configurar CLINICA_CNES]",
  endereco: env("CLINICA_ENDERECO") ?? "[configurar CLINICA_ENDERECO]",
  telefone: env("CLINICA_TELEFONE") ?? "[configurar CLINICA_TELEFONE]",
  prefixoSala: (env("CLINICA_NOME") ?? "homie").toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, ""),
};

/** Canal por onde o paciente chegou. "direto" = a própria clínica; os demais são parceiros cadastrados em clinica.canais. */
export const CANAL_DIRETO = "direto";
