/**
 * Acesso ao console: quem é o profissional e o que ele pode fazer em cada módulo.
 * Fonte única: clinica.permissoes_perfil + clinica.permissoes_profissional (migration 0017).
 * Toda ação do console declara [módulo, nível mínimo]; ação sem declaração é negada (padrão fechado).
 * Protótipo: senha compartilhada (PROTOTIPO_TOKEN) só enquanto PROTOTIPO_HABILITADO !== "false".
 */
import { db } from "./db.ts";

export const NIVEIS = ["nenhum", "ver", "editar", "decidir", "administrar"] as const;
export type Nivel = typeof NIVEIS[number];
export const MODULOS = ["fila", "ficha", "prescricao", "seguimento", "conversa", "protocolo", "indicadores", "equipe", "auditoria"] as const;
export type Modulo = typeof MODULOS[number];
export type Requisito = [Modulo, Nivel];

export interface Profissional { id: string; nome: string; papel: string; conselho: string | null; registro: string | null; uf: string | null; email?: string | null }
export interface Sessao { prof: Profissional; niveis: Record<Modulo, Nivel>; prototipo: boolean }

const ordem = (n: Nivel) => NIVEIS.indexOf(n);
export const atende = (tem: Nivel | undefined, precisa: Nivel) => ordem(tem ?? "nenhum") >= ordem(precisa);
export const pode = (s: Sessao, [m, n]: Requisito) => atende(s.niveis[m], n);

/** Nível efetivo: ajuste individual vence o perfil; sem linha = nenhum. Puro, para testes. */
export function calcularNiveis(papel: string, perfil: { papel: string; modulo: string; nivel: string }[], ajustes: { modulo: string; nivel: string }[]): Record<Modulo, Nivel> {
  const r = Object.fromEntries(MODULOS.map((m) => [m, "nenhum"])) as Record<Modulo, Nivel>;
  for (const p of perfil) if (p.papel === papel && (MODULOS as readonly string[]).includes(p.modulo)) r[p.modulo as Modulo] = p.nivel as Nivel;
  for (const a of ajustes) if ((MODULOS as readonly string[]).includes(a.modulo)) r[a.modulo as Modulo] = a.nivel as Nivel;
  return r;
}

let TOKEN = Deno.env.get("PROTOTIPO_TOKEN") ?? "";
const PROTOTIPO = Deno.env.get("PROTOTIPO_HABILITADO") !== "false";

export async function autenticar(req: Request): Promise<Sessao | null> {
  const s = db();
  const jwt = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (jwt && jwt.split(".").length === 3) {
    const { data: u } = await s.auth.getUser(jwt);
    const user = u?.user;
    if (user) {
      let { data: prof } = await s.from("profissionais").select("*").eq("auth_user_id", user.id).eq("ativo", true).maybeSingle();
      // Primeiro login: vincula pelo e-mail cadastrado pela gestão
      if (!prof && user.email) {
        const { data: porEmail } = await s.from("profissionais").select("*").ilike("email", user.email).eq("ativo", true).is("auth_user_id", null).maybeSingle();
        if (porEmail) {
          await s.from("profissionais").update({ auth_user_id: user.id }).eq("id", porEmail.id);
          await s.from("auditoria").insert({ acao: "LOGIN_VINCULADO", tabela: "profissionais", registro_id: porEmail.id, dados: { email: user.email } });
          prof = { ...porEmail, auth_user_id: user.id };
        }
      }
      if (!prof) return null;
      const [{ data: perfil }, { data: ajustes }] = await Promise.all([
        s.from("permissoes_perfil").select("papel, modulo, nivel").eq("papel", prof.papel),
        s.from("permissoes_profissional").select("modulo, nivel").eq("profissional_id", prof.id),
      ]);
      return { prof, niveis: calcularNiveis(prof.papel, perfil ?? [], ajustes ?? []), prototipo: false };
    }
  }
  if (!PROTOTIPO) return null;
  if (!TOKEN) TOKEN = (await s.from("prototipo_config").select("token").eq("id", 1).maybeSingle()).data?.token ?? "";
  if (!TOKEN || req.headers.get("x-prototipo-token") !== TOKEN) return null;
  const { data: prof } = await s.from("profissionais").select("*").eq("nome", "Médico Protótipo (simulação)").maybeSingle();
  if (!prof) return null;
  return { prof, niveis: Object.fromEntries(MODULOS.map((m) => [m, "administrar"])) as Record<Modulo, Nivel>, prototipo: true };
}

/** Requisitos por ação. Ação fora do mapa = negada. */
export const ACOES: Record<string, Record<string, Requisito>> = {
  kanban: {
    listar: ["fila", "ver"], prontidao: ["equipe", "administrar"], cobertura_listar: ["fila", "ver"], cobertura_salvar: ["equipe", "administrar"], cobertura_desativar: ["equipe", "administrar"], cobertura_avisado: ["fila", "editar"], tarefas: ["fila", "ver"], serie: ["fila", "ver"], mover: ["fila", "decidir"], concluir: ["fila", "editar"],
    reengajar: ["conversa", "editar"], mensagens: ["conversa", "ver"], responder: ["conversa", "editar"], conversas: ["conversa", "ver"], conversa_modo: ["conversa", "editar"], canal_qualidade: ["conversa", "administrar"], canal_melhoria_salvar: ["conversa", "administrar"], ia_fila: ["conversa", "ver"], ia_validar: ["conversa", "editar"], ia_politica: ["conversa", "ver"], ia_politica_salvar: ["equipe", "administrar"],
    indicadores: ["indicadores", "ver"], equipe: ["equipe", "ver"], semear: ["equipe", "administrar"], marcar_teste: ["equipe", "administrar"],
    respostas: ["protocolo", "ver"], resposta_usar: ["conversa", "editar"], resposta_salvar: ["protocolo", "editar"], resposta_status: ["protocolo", "administrar"],
  },
  prontuario: {
    ficha: ["ficha", "ver"], item: ["ficha", "ver"], desvios: ["ficha", "ver"], historico_salvar: ["ficha", "editar"], cid_buscar: ["ficha", "ver"],
    upload_url: ["ficha", "editar"], arquivo_conteudo: ["ficha", "ver"], arquivo_registrar: ["ficha", "editar"], exame_salvar: ["ficha", "editar"], exame_extrair: ["ficha", "editar"], exames_confirmar_lote: ["ficha", "editar"], exames_interpretar: ["ficha", "editar"], exames_interpretacao_validar: ["ficha", "editar"],
    bloquear: ["ficha", "decidir"], cep: ["ficha", "editar"], dados_salvar: ["ficha", "editar"], pedir_dados: ["conversa", "editar"], pedir_exames: ["conversa", "editar"], excecao_solicitar: ["prescricao", "decidir"], excecao_decidir: ["prescricao", "decidir"], excecao_cancelar: ["prescricao", "decidir"], excecoes_log: ["prescricao", "decidir"],
    prescricao: ["prescricao", "ver"], salvaguarda_marcar: ["prescricao", "decidir"], tcle_enviar: ["prescricao", "decidir"],
    receita_registrar: ["prescricao", "decidir"], receita_enviar: ["prescricao", "decidir"],
  },
  seguimento: { gerar: ["seguimento", "editar"], ultimo: ["seguimento", "ver"], decidir: ["seguimento", "decidir"] },
  plano: {
    ultimo: ["seguimento", "ver"], rascunho: ["seguimento", "editar"], personalizar: ["seguimento", "editar"], salvar: ["seguimento", "editar"],
    publicar: ["seguimento", "decidir"], revogar: ["seguimento", "decidir"], conteudos: ["protocolo", "ver"], conteudo_verificar: ["protocolo", "editar"], conteudo_salvar: ["protocolo", "editar"], conteudo_status: ["protocolo", "administrar"],
  },
  // Modelo híbrido: biblioteca, agentes, parceiros, encaminhamentos, copiloto da enfermagem e indicadores
  modelo: {
    bib_listar: ["conversa", "ver"], bib_salvar: ["protocolo", "editar"], bib_aprovar: ["protocolo", "administrar"], bib_arquivar: ["protocolo", "administrar"],
    ag_listar: ["protocolo", "ver"], ag_salvar: ["protocolo", "administrar"], ag_testar: ["protocolo", "editar"], ag_liberar: ["protocolo", "administrar"], ag_concluir: ["protocolo", "administrar"], ag_reverter: ["protocolo", "administrar"], ag_caso_salvar: ["protocolo", "editar"],
    par_listar: ["fila", "ver"], par_salvar: ["equipe", "administrar"],
    enc_listar: ["ficha", "ver"], enc_criar: ["ficha", "editar"], enc_atualizar: ["ficha", "editar"], enc_salvar: ["ficha", "editar"], enc_carta_ia: ["ficha", "editar"], enc_emitir: ["ficha", "editar"], enc_pdf: ["ficha", "ver"], enc_enviar: ["ficha", "editar"], enc_compartilhar: ["ficha", "editar"], benef_salvar: ["ficha", "editar"],
    enf_fila: ["fila", "ver"], indicadores_modelo: ["indicadores", "ver"],
  },
  // Função "prototipo": ficha e decisão inicial servem ao console de produção; o simulador só para quem administra a equipe
  agenda: {
    listar: ["fila", "ver"], disponibilidade: ["fila", "ver"], disponibilidade_salvar: ["fila", "editar"], bloqueio_salvar: ["fila", "editar"], bloqueio_remover: ["fila", "editar"],
    horarios: ["fila", "ver"], marcar: ["conversa", "editar"], convidar: ["conversa", "editar"], cancelar: ["conversa", "editar"],
    entrar: ["ficha", "editar"], registro_salvar: ["ficha", "editar"], finalizar: ["ficha", "decidir"], falta: ["ficha", "editar"],
    config: ["fila", "ver"], config_salvar: ["protocolo", "administrar"], pdf: ["ficha", "ver"],
  },
  prototipo: {
    paciente: ["ficha", "ver"], fila: ["fila", "ver"], decidir: ["fila", "decidir"], devolver: ["conversa", "editar"],
    site: ["equipe", "administrar"], mensagem: ["equipe", "administrar"], conversa: ["equipe", "administrar"], checkin: ["equipe", "administrar"], reset: ["equipe", "administrar"],
  },
};

/** Ações clínicas que, além do nível, exigem profissão habilitada (não basta ajuste individual). */
export const SO_MEDICO = new Set(["prontuario.receita_registrar", "prontuario.receita_enviar", "prontuario.salvaguarda_marcar", "prontuario.tcle_enviar", "prontuario.excecao_solicitar", "prontuario.excecao_decidir", "seguimento.decidir", "kanban.mover", "prototipo.decidir", "plano.publicar"]);
export const eMedico = (p: Profissional) => p.papel === "medico" || p.papel === "diretor_tecnico";

/** Confere sessão + ação. Devolve a sessão ou a resposta de erro pronta. */
export async function exigir(req: Request, funcao: string, acao: string): Promise<{ ses: Sessao } | { erro: string; status: number }> {
  const ses = await autenticar(req);
  if (!ses) return { erro: "não autorizado", status: 401 };
  const r = ACOES[funcao]?.[acao];
  if (!r) return { erro: "ação não permitida", status: 403 };
  if (!pode(ses, r)) return { erro: `sem permissão: ${r[0]} (${r[1]})`, status: 403 };
  if (SO_MEDICO.has(`${funcao}.${acao}`) && !eMedico(ses.prof)) return { erro: "ação restrita a médico", status: 403 };
  return { ses };
}
