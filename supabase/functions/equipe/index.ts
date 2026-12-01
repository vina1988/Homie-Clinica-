/**
 * Equipe e acessos (console). Login por e-mail com código (Supabase Auth); a gestão cadastra o profissional antes.
 * POST { acao, ... } com Authorization: Bearer <JWT do profissional>.
 *  me                                   → quem sou e o que posso em cada módulo (qualquer profissional ativo)
 *  listar                               → profissionais, ajustes e matriz por perfil          [equipe: ver]
 *  salvar   { id?, nome, papel, conselho?, registro?, uf?, email, telefone? } → cria/edita   [equipe: administrar]
 *  ajuste   { profissional_id, modulo, nivel|null, justificativa }            → mais/menos poder [equipe: administrar]
 *  ativo    { profissional_id, ativo: boolean }                                → desativa/reativa [equipe: administrar]
 *  verificar_registro { profissional_id }   → confere o registro no conselho (só diretor técnico)
 * Regras: só o diretor técnico cria/edita médico ou diretor técnico, verifica registro e concede "administrar"
 * em protocolo e prescrição; perfis não clínicos (suporte, gestor) nunca recebem acesso a dados clínicos;
 * ninguém altera o próprio acesso; sempre fica ao menos um diretor técnico ativo.
 */
import { db, json, cors } from "../_shared/db.ts";
import { autenticar, MODULOS, NIVEIS, type Modulo, type Nivel, type Sessao, pode } from "../_shared/acesso.ts";

const PAPEIS = ["diretor_tecnico", "medico", "enfermagem", "nutricionista", "psicologo", "educador_fisico", "suporte", "gestor"];
const CONSELHO: Record<string, string> = { diretor_tecnico: "CRM", medico: "CRM", enfermagem: "COREN", nutricionista: "CRN", psicologo: "CRP", educador_fisico: "CREF" };
const NAO_CLINICOS = ["suporte", "gestor"];
const MODULOS_CLINICOS: Modulo[] = ["ficha", "prescricao", "seguimento"];
const UFS = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const ses = await autenticar(req);
  if (!ses) return json({ erro: "não autorizado" }, 401);
  const b = await req.json().catch(() => ({}));
  const s = db();
  const eu = ses.prof;
  const souDT = eu.papel === "diretor_tecnico";
  const audit = (acao: string, registro_id: string | null, dados: unknown) =>
    s.from("auditoria").insert({ acao, tabela: "profissionais", registro_id, dados: { ...(dados as object), por: eu.id } });
  const precisa = (m: Modulo, n: Nivel) => pode(ses as Sessao, [m, n]);

  try {
    if (b.acao === "me") {
      const { data: mods } = await s.from("modulos").select("*").order("ordem");
      return json({ profissional: { id: eu.id, nome: eu.nome, papel: eu.papel, conselho: eu.conselho, registro: eu.registro, uf: eu.uf }, niveis: ses.niveis, modulos: mods, prototipo: ses.prototipo });
    }

    if (b.acao === "listar") {
      if (!precisa("equipe", "ver")) return json({ erro: "sem permissão: equipe (ver)" }, 403);
      const [{ data: profs }, { data: ajustes }, { data: perfis }, { data: mods }] = await Promise.all([
        s.from("profissionais").select("id, nome, papel, conselho, registro, uf, email, telefone, ativo, registro_verificado_em, desativado_em, created_at, auth_user_id").neq("nome", "Médico Protótipo (simulação)").order("nome"),
        s.from("permissoes_profissional").select("*"),
        s.from("permissoes_perfil").select("*"),
        s.from("modulos").select("*").order("ordem"),
      ]);
      return json({ profissionais: (profs ?? []).map((p) => ({ ...p, auth_user_id: undefined, primeiro_acesso_feito: !!p.auth_user_id })), ajustes, perfis, modulos: mods, niveis: NIVEIS, papeis: PAPEIS });
    }

    if (b.acao === "salvar") {
      if (!precisa("equipe", "administrar")) return json({ erro: "sem permissão: equipe (administrar)" }, 403);
      const papel = String(b.papel ?? ""); const email = String(b.email ?? "").trim().toLowerCase(); const nome = String(b.nome ?? "").replace(/\s+/g, " ").trim();
      if (!PAPEIS.includes(papel)) return json({ erro: "perfil inválido" }, 400);
      if (nome.split(" ").length < 2) return json({ erro: "informe nome e sobrenome" }, 400);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ erro: "e-mail inválido" }, 400);
      if (["medico", "diretor_tecnico"].includes(papel) && !souDT) return json({ erro: "só o diretor técnico cadastra médicos" }, 403);
      const conselho = CONSELHO[papel] ?? null;
      const uf = b.uf ? String(b.uf).toUpperCase() : null;
      const registro = b.registro ? String(b.registro).replace(/\D/g, "") : null;
      if (conselho && (!registro || !uf || !UFS.includes(uf))) return json({ erro: `informe o número do ${conselho} e a UF` }, 400);
      const reg = { nome, papel, email, telefone: b.telefone ?? null, conselho, registro, uf };
      if (b.id) {
        if (b.id === eu.id && papel !== eu.papel) return json({ erro: "você não pode alterar o próprio perfil" }, 403);
        const { data: atual } = await s.from("profissionais").select("papel, registro, uf").eq("id", b.id).single();
        if (["medico", "diretor_tecnico"].includes(atual!.papel) && !souDT) return json({ erro: "só o diretor técnico edita médicos" }, 403);
        if (atual!.papel === "diretor_tecnico" && papel !== "diretor_tecnico") {
          const { count } = await s.from("profissionais").select("id", { count: "exact", head: true }).eq("papel", "diretor_tecnico").eq("ativo", true);
          if ((count ?? 0) <= 1) return json({ erro: "precisa haver ao menos um diretor técnico ativo" }, 400);
        }
        const mudouRegistro = atual!.registro !== registro || atual!.uf !== uf;
        const { error } = await s.from("profissionais").update({ ...reg, ...(mudouRegistro ? { registro_verificado_em: null, registro_verificado_por: null } : {}) }).eq("id", b.id);
        if (error) return json({ erro: error.message.includes("email") ? "e-mail já cadastrado" : error.message }, 400);
        await audit("PROFISSIONAL_EDITADO", b.id, { papel, mudouRegistro });
        return json({ ok: true, id: b.id });
      }
      // Novo: cria o usuário de login (sem senha; entra com código por e-mail)
      const { data: novo, error } = await s.from("profissionais").insert({ ...reg, ativo: true, criado_por: eu.id }).select("id").single();
      if (error) return json({ erro: error.message.includes("email") ? "e-mail já cadastrado" : error.message }, 400);
      const { error: eAuth } = await s.auth.admin.createUser({ email, email_confirm: true });
      if (eAuth && !/already|registered|exists/i.test(eAuth.message)) console.error("auth createUser", eAuth.message);
      await audit("PROFISSIONAL_CRIADO", novo.id, { papel });
      return json({ ok: true, id: novo.id, aviso: conselho ? `Confira o registro no ${conselho} antes de liberar atendimentos (ação "verificar registro").` : null });
    }

    if (b.acao === "ajuste") {
      if (!precisa("equipe", "administrar")) return json({ erro: "sem permissão: equipe (administrar)" }, 403);
      const modulo = String(b.modulo) as Modulo; const nivel = b.nivel == null ? null : String(b.nivel) as Nivel;
      if (!MODULOS.includes(modulo)) return json({ erro: "módulo inválido" }, 400);
      if (nivel && !NIVEIS.includes(nivel)) return json({ erro: "nível inválido" }, 400);
      if (b.profissional_id === eu.id) return json({ erro: "você não pode alterar o próprio acesso" }, 403);
      const { data: alvo } = await s.from("profissionais").select("papel").eq("id", b.profissional_id).single();
      if (!alvo) return json({ erro: "profissional não encontrado" }, 404);
      if (["medico", "diretor_tecnico"].includes(alvo.papel) && !souDT) return json({ erro: "só o diretor técnico altera acesso de médicos" }, 403);
      if (nivel && NAO_CLINICOS.includes(alvo.papel) && MODULOS_CLINICOS.includes(modulo) && nivel !== "nenhum") return json({ erro: "perfis não clínicos não recebem acesso a dados clínicos (sigilo)" }, 400);
      if (nivel === "administrar" && ["protocolo", "prescricao"].includes(modulo) && !souDT) return json({ erro: "só o diretor técnico concede 'administrar' em protocolo e prescrição" }, 403);
      if (modulo === "prescricao" && nivel === "decidir" && !["medico", "diretor_tecnico"].includes(alvo.papel)) return json({ erro: "decidir prescrição é exclusivo de médico" }, 400);
      if (nivel === null) {
        await s.from("permissoes_profissional").delete().eq("profissional_id", b.profissional_id).eq("modulo", modulo);
        await audit("ACESSO_AJUSTE_REMOVIDO", b.profissional_id, { modulo });
        return json({ ok: true });
      }
      const just = String(b.justificativa ?? "").trim();
      if (just.length < 10) return json({ erro: "justifique o ajuste (mínimo 10 caracteres)" }, 400);
      const { error } = await s.from("permissoes_profissional").upsert({ profissional_id: b.profissional_id, modulo, nivel, justificativa: just, definido_por: eu.id, definido_em: new Date().toISOString() });
      if (error) return json({ erro: error.message }, 400);
      await audit("ACESSO_AJUSTADO", b.profissional_id, { modulo, nivel, justificativa: just });
      return json({ ok: true });
    }

    if (b.acao === "ativo") {
      if (!precisa("equipe", "administrar")) return json({ erro: "sem permissão: equipe (administrar)" }, 403);
      if (b.profissional_id === eu.id) return json({ erro: "você não pode desativar o próprio acesso" }, 403);
      const { data: alvo } = await s.from("profissionais").select("papel").eq("id", b.profissional_id).single();
      if (!alvo) return json({ erro: "profissional não encontrado" }, 404);
      if (["medico", "diretor_tecnico"].includes(alvo.papel) && !souDT) return json({ erro: "só o diretor técnico desativa médicos" }, 403);
      const ativo = !!b.ativo;
      await s.from("profissionais").update({ ativo, desativado_em: ativo ? null : new Date().toISOString() }).eq("id", b.profissional_id);
      await audit(ativo ? "PROFISSIONAL_REATIVADO" : "PROFISSIONAL_DESATIVADO", b.profissional_id, {});
      return json({ ok: true });
    }

    if (b.acao === "verificar_registro") {
      if (!souDT) return json({ erro: "só o diretor técnico confere registros" }, 403);
      await s.from("profissionais").update({ registro_verificado_em: new Date().toISOString(), registro_verificado_por: eu.id }).eq("id", b.profissional_id);
      await audit("REGISTRO_VERIFICADO", b.profissional_id, {});
      return json({ ok: true });
    }

    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    console.error("equipe", e);
    return json({ erro: "erro interno" }, 500);
  }
});
