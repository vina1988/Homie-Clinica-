/**
 * Certificado digital do profissional (fase 1: A1 guardado cifrado no Supabase Vault). POST { acao, ... } com login.
 *  status                    → dados do certificado ativo (titular, emissor, validade); nunca devolve o arquivo
 *  enviar { pfx_b64, senha } → confere a senha, lê os dados, guarda o arquivo no cofre e descarta a senha
 *  remover                   → apaga o arquivo do cofre e desativa
 *  testar { senha }          → confere se a senha abre o certificado guardado (sem assinar nada)
 * Cada profissional só mexe no próprio certificado. A senha nunca é gravada nem registrada.
 */
import { db, json, cors } from "../_shared/db.ts";
import { autenticar } from "../_shared/acesso.ts";
import { lerCertificado, deB64 } from "../_shared/assinatura.ts";

const MAX_BYTES = 30_000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const ses = await autenticar(req);
  if (!ses || ses.prototipo) return json({ erro: "Entre com o seu login para gerenciar o seu certificado." }, 401);
  const b = await req.json().catch(() => ({}));
  const s = db(), prof = ses.prof;
  const ativo = async () => (await s.from("certificados").select("id, tipo, titular, cpf_mascarado, emissor, serial, icp_brasil, valido_de, valido_ate, criado_em, vault_secret_id").eq("profissional_id", prof.id).eq("ativo", true).maybeSingle()).data;
  const audit = (acao: string, dados: unknown) => s.from("auditoria").insert({ ator: prof.id, acao, tabela: "certificados", dados });
  const publico = (c: Record<string, unknown> | null) => c ? { ...c, vault_secret_id: undefined } : null;

  try {
    if (b.acao === "status") return json({ certificado: publico(await ativo()) });

    if (b.acao === "enviar") {
      if (typeof b.pfx_b64 !== "string" || typeof b.senha !== "string" || !b.senha) return json({ erro: "Envie o arquivo .pfx e a senha." }, 400);
      const pfx = deB64(b.pfx_b64);
      if (!pfx.length || pfx.length > MAX_BYTES) return json({ erro: "Arquivo inválido: o certificado A1 tem poucos KB (.pfx ou .p12)." }, 400);
      let meta;
      try { meta = lerCertificado(pfx, b.senha); }
      catch (e) {
        const m = (e as Error).message;
        if (m === "senha") return json({ erro: "Senha do certificado incorreta." }, 400);
        // Detalhe técnico vem da biblioteca de leitura (algoritmo/estrutura do arquivo); nunca contém a senha
        const det = m.replace(/^arquivo:\s*/, "").slice(0, 160);
        console.warn("certificado: leitura falhou:", det, "| bytes:", pfx.length);
        const algoritmo = /unsupported|oid|senha aceita/i.test(det);
        return json({ erro: algoritmo
          ? `O arquivo usa uma cifra que a plataforma ainda não lê (${det}). Exporte de novo o certificado pelo Windows com a opção "TripleDES-SHA1" e envie o novo .pfx.`
          : `Não foi possível ler o certificado (${det}). Confira se é o arquivo .pfx/.p12 do certificado A1.` }, 400);
      }
      if (new Date(meta.valido_ate) < new Date()) return json({ erro: `Certificado vencido em ${new Date(meta.valido_ate).toLocaleDateString("pt-BR")}. Use o certificado renovado.` }, 400);
      if (!meta.icp_brasil) return json({ erro: "Este certificado não foi emitido por uma autoridade da ICP-Brasil. A Resolução CFM 2.299/2021 exige ICP-Brasil." }, 400);
      const anterior = await ativo();
      const { data: secretId, error: ev } = await s.rpc("cert_guardar", { p_pfx_b64: b.pfx_b64, p_nome: `cert_${prof.id}_${Date.now()}` });
      if (ev || !secretId) return json({ erro: "Falha ao guardar no cofre: " + (ev?.message ?? "sem id") }, 500);
      if (anterior) {
        await s.from("certificados").update({ ativo: false, removido_em: new Date().toISOString() }).eq("id", anterior.id);
        await s.rpc("cert_apagar", { p_secret: anterior.vault_secret_id });
      }
      const { data: novo, error } = await s.from("certificados").insert({ profissional_id: prof.id, vault_secret_id: secretId, tipo: "A1", ...meta }).select("id, tipo, titular, cpf_mascarado, emissor, serial, icp_brasil, valido_de, valido_ate, criado_em").single();
      if (error) { await s.rpc("cert_apagar", { p_secret: secretId }); return json({ erro: error.message }, 400); }
      await audit(anterior ? "CERTIFICADO_SUBSTITUIDO" : "CERTIFICADO_ENVIADO", { certificado_id: novo.id, titular: meta.titular, serial: meta.serial, valido_ate: meta.valido_ate });
      const nomeConfere = meta.titular.toUpperCase().split(/\s+/)[0] === String(prof.nome ?? "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/\s+/)[0];
      return json({ certificado: novo, aviso: nomeConfere ? null : `Atenção: o titular do certificado (${meta.titular}) não parece ser ${prof.nome}. Cada profissional deve usar o próprio certificado.` });
    }

    if (b.acao === "testar") {
      const c = await ativo(); if (!c) return json({ erro: "Nenhum certificado cadastrado." }, 404);
      const { data: pfxB64 } = await s.rpc("cert_ler", { p_secret: c.vault_secret_id });
      try { lerCertificado(deB64(String(pfxB64)), String(b.senha ?? "")); return json({ ok: true }); }
      catch { return json({ erro: "Senha do certificado incorreta." }, 400); }
    }

    if (b.acao === "remover") {
      const c = await ativo(); if (!c) return json({ ok: true });
      await s.rpc("cert_apagar", { p_secret: c.vault_secret_id });
      await s.from("certificados").update({ ativo: false, removido_em: new Date().toISOString() }).eq("id", c.id);
      await audit("CERTIFICADO_REMOVIDO", { certificado_id: c.id });
      return json({ ok: true });
    }
    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    console.error("certificado", (e as Error).message);  // nunca loga o corpo (tem a senha)
    return json({ erro: "Falha inesperada." }, 500);
  }
});
