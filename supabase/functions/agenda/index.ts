/**
 * Agenda e teleconsulta. POST { acao, ... }.
 *
 * Públicas (sala de espera do paciente, autenticadas pelo token do agendamento):
 *  sala { token }                 → dados da consulta, se a sala está aberta e se falta o aceite de telessaúde
 *  sala_aceite { token }          → registra o aceite de telessaúde (Lei 14.510/2022; Res. CFM 2.314/2022)
 *  sala_entrar { token }          → link de vídeo do paciente (só dentro da janela) e registra a entrada
 *
 * Console (login do profissional):
 *  listar { de?, ate?, todos? }            agenda (do próprio profissional; `todos` para quem administra a equipe)
 *  disponibilidade { profissional_id? }    faixas semanais
 *  disponibilidade_salvar { profissional_id?, dominio, faixas:[{dia_semana,inicio,fim,duracao_min}] }
 *  bloqueio_salvar / bloqueio_remover      férias e compromissos
 *  horarios { dominio, paciente_id? }      horários livres (equipe pode encaixar sem antecedência)
 *  marcar { paciente_id, profissional_id, inicio, dominio, tarefa_id? }   equipe marca pelo paciente
 *  convidar { paciente_id, dominio, tarefa_id? }   manda a lista de horários no WhatsApp (precisa da janela aberta)
 *  cancelar { id, motivo }                 avisa o paciente (WhatsApp na janela + e-mail)
 *  entrar { id }                           abre a sala, cria o rascunho do atendimento, marca "em andamento"
 *  registro_salvar { id, ...campos }       salva o prontuário da consulta (antes de assinar)
 *  finalizar { id }                        assina e trava o registro; consulta realizada
 *  falta { id }                            paciente não compareceu → tarefa para oferecer novo horário
 *  config / config_salvar                  regras gerais (antecedência, janela, lembretes)
 */
import { normalizarCid } from "../_shared/cid10.ts";
import { db, json, cors, binario } from "../_shared/db.ts";
import { tarefaUnica } from "../_shared/tarefas.ts";
import { exigir, pode, eMedico } from "../_shared/acesso.ts";
import * as wa from "../_shared/whatsapp.ts";
import { horariosLivres, opcoesParaPaciente, reservar, cancelar, entrarNaSala, textoConfirmacao, emailConsulta, linkSala, configAgenda, identProf } from "../_shared/teleconsulta.ts";
import { rotuloSlot, idSlot, salaAberta, quandoExtenso } from "../_shared/agenda.ts";
import { MARCA } from "../_shared/marca.ts";
import { lerCertificado, gerarPdfRegistro, assinarPdf, deB64 } from "../_shared/assinatura.ts";

const TCLE_TELESSAUDE = `Ao entrar, você concorda em ser atendido(a) por telemedicina (Lei 14.510/2022 e Resolução CFM 2.314/2022): a consulta acontece por vídeo, com o mesmo sigilo de uma consulta presencial, e fica registrada no seu prontuário. A consulta não é gravada. Você pode pedir atendimento presencial a qualquer momento. Em caso de emergência, procure o pronto-socorro ou ligue 192.`;
const CAMPOS = ["queixa", "anamnese", "exame_fisico", "hipoteses", "cid10", "conduta", "orientacoes", "proximo_retorno", "dados_informados"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const b = await req.json().catch(() => ({}));
  const s = db();
  const agora = new Date();

  // ---------- públicas: sala de espera ----------
  if (["sala", "sala_aceite", "sala_entrar"].includes(b.acao)) {
    if (typeof b.token !== "string" || !/^[0-9a-f]{48}$/.test(b.token)) return json({ erro: "link inválido" }, 400);
    const { data: ag } = await s.from("agendamentos").select("*").eq("token", b.token).maybeSingle();
    if (!ag) return json({ erro: "Consulta não encontrada. Confira o link mais recente que enviamos." }, 404);
    const [{ data: pac }, { data: prof }, { data: tcle }] = await Promise.all([
      s.from("pacientes").select("id, nome").eq("id", ag.paciente_id).single(),
      s.from("profissionais").select("nome, conselho, registro, uf, papel").eq("id", ag.profissional_id).single(),
      s.from("consentimentos").select("id").eq("paciente_id", ag.paciente_id).eq("tipo", "telessaude").eq("aceito", true).limit(1).maybeSingle(),
    ]);
    const cfg = await configAgenda(s);
    const aberta = ["marcado", "confirmado", "em_andamento"].includes(ag.status) && salaAberta(new Date(ag.inicio), new Date(ag.fim), agora, cfg.link_abre_min);
    if (b.acao === "sala") {
      return json({ status: ag.status, inicio: ag.inicio, fim: ag.fim, aberta, abre_em: new Date(new Date(ag.inicio).getTime() - cfg.link_abre_min * 60000).toISOString(),
        paciente: String(pac?.nome ?? "").split(" ")[0] || null, profissional: prof ? identProf(prof) : null,
        precisa_aceite: !tcle, texto_aceite: TCLE_TELESSAUDE, clinica: MARCA.nome });
    }
    if (b.acao === "sala_aceite") {
      if (!tcle) await s.from("consentimentos").insert({ paciente_id: ag.paciente_id, tipo: "telessaude", versao_termo: "sala-2026-12", aceito: true, canal: "sala_espera",
        evidencia: { texto: TCLE_TELESSAUDE, agendamento_id: ag.id, ua: req.headers.get("user-agent")?.slice(0, 200) ?? null, quando: agora.toISOString() } });
      return json({ ok: true });
    }
    // sala_entrar
    if (!aberta) return json({ erro: ag.status === "cancelado" ? "Esta consulta foi cancelada." : "A sala ainda não está aberta.", aberta: false }, 409);
    if (!tcle) return json({ erro: "Antes de entrar, confirme o aceite da teleconsulta.", precisa_aceite: true }, 409);
    try {
      const sala = await entrarNaSala(s, ag, { papel: "paciente", nome: String(pac?.nome ?? "Paciente").split(" ")[0] });
      if (!ag.paciente_entrou_em) await s.from("agendamentos").update({ paciente_entrou_em: agora.toISOString() }).eq("id", ag.id);
      return json({ url: sala.url, provedor: sala.provedor });
    } catch (e) { console.error(e); return json({ erro: "Não conseguimos abrir a sala agora. Tente de novo em instantes ou avise a equipe pelo WhatsApp." }, 502); }
  }

  // ---------- console ----------
  const ex = await exigir(req, "agenda", String(b.acao ?? ""));
  if ("erro" in ex) return json({ erro: ex.erro }, ex.status);
  const ses = ex.ses, prof = ses.prof;
  const admin = pode(ses, ["equipe", "administrar"]);
  const audit = (acao: string, id: string | null, dados: unknown = {}) => s.from("auditoria").insert({ ator: prof.id, acao, tabela: "agendamentos", registro_id: id, dados });
  const carregarAg = async (id: string) => (await s.from("agendamentos").select("*").eq("id", id).maybeSingle()).data;
  const doProprio = (ag: { profissional_id: string }) => ag.profissional_id === prof.id || admin;

  try {
    if (b.acao === "listar") {
      const de = b.de ?? new Date(agora.getTime() - 86400000).toISOString(), ate = b.ate ?? new Date(agora.getTime() + 30 * 86400000).toISOString();
      let q = s.from("v_agenda").select("*").gte("inicio", de).lte("inicio", ate).order("inicio").limit(500);
      if (!(b.todos && admin)) q = q.eq("profissional_id", prof.id);
      if (!b.incluir_teste) q = q.eq("teste", false);
      const { data, error } = await q;
      return error ? json({ erro: error.message }, 400) : json({ agenda: data, eu: prof.id, admin });
    }

    if (b.acao === "disponibilidade") {
      const pid = admin && b.profissional_id ? b.profissional_id : prof.id;
      const [{ data: faixas }, { data: bloq }, { data: profs }] = await Promise.all([
        s.from("disponibilidade").select("*").eq("profissional_id", pid).eq("ativo", true).order("dia_semana").order("inicio"),
        s.from("bloqueios_agenda").select("*").eq("profissional_id", pid).gte("fim", agora.toISOString()).order("inicio"),
        admin ? s.from("profissionais").select("id, nome, papel").eq("ativo", true).neq("papel", "suporte").order("nome") : Promise.resolve({ data: null }),
      ]);
      return json({ profissional_id: pid, faixas, bloqueios: bloq, profissionais: profs, config: await configAgenda(s) });
    }
    if (b.acao === "disponibilidade_salvar") {
      const pid = admin && b.profissional_id ? b.profissional_id : prof.id;
      const dominio = String(b.dominio ?? "medico");
      const faixas = Array.isArray(b.faixas) ? b.faixas : [];
      for (const f of faixas) {
        if (!(f.dia_semana >= 0 && f.dia_semana <= 6) || !/^\d{2}:\d{2}$/.test(f.inicio) || !/^\d{2}:\d{2}$/.test(f.fim) || f.fim <= f.inicio) return json({ erro: "faixa inválida: confira dia e horários" }, 400);
        if (!(Number(f.duracao_min) >= 10 && Number(f.duracao_min) <= 60)) return json({ erro: "duração entre 10 e 60 minutos" }, 400);
      }
      await s.from("disponibilidade").update({ ativo: false }).eq("profissional_id", pid).eq("dominio", dominio).eq("ativo", true);
      if (faixas.length) {
        const { error } = await s.from("disponibilidade").insert(faixas.map((f: Record<string, unknown>) => ({ profissional_id: pid, dominio, dia_semana: f.dia_semana, inicio: f.inicio, fim: f.fim, duracao_min: Number(f.duracao_min) })));
        if (error) return json({ erro: error.message }, 400);
      }
      await audit("AGENDA_DISPONIBILIDADE", null, { profissional_id: pid, dominio, faixas: faixas.length });
      return json({ ok: true });
    }
    if (b.acao === "bloqueio_salvar") {
      const pid = admin && b.profissional_id ? b.profissional_id : prof.id;
      const ini = new Date(b.inicio), fim = new Date(b.fim);
      if (!(+fim > +ini)) return json({ erro: "período inválido" }, 400);
      const { data: conflito } = await s.from("agendamentos").select("id, inicio").eq("profissional_id", pid).in("status", ["marcado", "confirmado"]).lt("inicio", fim.toISOString()).gt("fim", ini.toISOString());
      await s.from("bloqueios_agenda").insert({ profissional_id: pid, inicio: ini.toISOString(), fim: fim.toISOString(), motivo: b.motivo ?? null });
      return json({ ok: true, consultas_no_periodo: conflito?.length ?? 0 });
    }
    if (b.acao === "bloqueio_remover") {
      const q = s.from("bloqueios_agenda").delete().eq("id", b.id);
      await (admin ? q : q.eq("profissional_id", prof.id));
      return json({ ok: true });
    }

    if (b.acao === "horarios") {
      const { slots } = await horariosLivres(s, { dominio: b.dominio ?? "medico", equipe: true, profissional_id: b.profissional_id });
      return json({ horarios: slots.slice(0, 60).map((x) => ({ profissional_id: x.profissional_id, inicio: x.inicio, fim: x.fim, rotulo: rotuloSlot(x.inicio) })) });
    }
    if (b.acao === "marcar") {
      const r = await reservar(s, { paciente_id: b.paciente_id, profissional_id: b.profissional_id, inicio: new Date(b.inicio), dominio: b.dominio ?? "medico", origem: "equipe", tarefa_id: b.tarefa_id, equipe: true });
      if ("erro" in r) return json({ erro: r.erro === "ocupado" ? "Esse horário acabou de ser ocupado. Escolha outro." : r.erro === "ja_tem" ? "O paciente já tem consulta marcada nesta área." : r.detalhe }, 409);
      await audit("AGENDA_MARCADA_EQUIPE", r.agendamento.id);
      await avisarPaciente(r.agendamento, "confirmacao");
      return json({ agendamento: r.agendamento });
    }
    if (b.acao === "convidar") {
      const { data: pac } = await s.from("pacientes").select("id, wa_id, nome").eq("id", b.paciente_id).single();
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", pac!.id).single();
      if (!wa.dentroJanela24h(conv?.ultima_entrada_em)) return json({ erro: "O paciente não escreve há mais de 24 h: o WhatsApp só permite mensagem livre dentro da janela. Use \"marcar\" e o paciente recebe a confirmação por e-mail." }, 409);
      const { slots, cfg } = await horariosLivres(s, { dominio: b.dominio ?? "medico" });
      const ops = opcoesParaPaciente(slots, cfg.max_opcoes);
      if (!ops.length) return json({ erro: "Não há horários livres na janela. Cadastre disponibilidade na Agenda." }, 409);
      await s.from("convites_agenda").insert({ paciente_id: pac!.id, dominio: b.dominio ?? "medico", tarefa_id: b.tarefa_id ?? null, criado_por: prof.id });
      const texto = `${String(pac!.nome ?? "").split(" ")[0] || "Olá"}, a equipe quer conversar com você por vídeo. Escolha o melhor horário (horário de Brasília). A consulta dura de 10 a 20 minutos.`;
      const r = await wa.lista(pac!.wa_id, texto, "Ver horários", ops.map((o) => ({ id: idSlot(o), titulo: rotuloSlot(o.inicio), descricao: `${o.duracao_min} min` })));
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "profissional", profissional_id: prof.id, wa_message_id: r.id, conteudo: texto, payload: r.body ?? null, tipo: "interactive" });
      await audit("AGENDA_CONVITE", null, { paciente_id: pac!.id, opcoes: ops.length });
      return json({ ok: true, opcoes: ops.length });
    }

    if (b.acao === "config") return json({ config: await configAgenda(s) });
    if (b.acao === "config_salvar") {
      const upd: Record<string, unknown> = { atualizado_em: agora.toISOString() };
      for (const k of ["antecedencia_dias_uteis", "janela_dias", "max_opcoes", "link_abre_min", "tolerancia_falta_min"]) if (b[k] !== undefined) upd[k] = Math.max(0, Math.min(60, Number(b[k]) || 0));
      for (const k of ["lembrete_vespera", "lembrete_1h", "lembrete_link", "lembrete_email", "lembrete_whatsapp"]) if (b[k] !== undefined) upd[k] = !!b[k];
      if (upd.max_opcoes !== undefined) upd.max_opcoes = Math.max(3, Math.min(9, upd.max_opcoes as number));
      await s.from("agenda_config").update(upd).eq("id", 1);
      await audit("AGENDA_CONFIG", null, upd);
      return json({ ok: true, config: await configAgenda(s) });
    }

    // Ações sobre um agendamento
    const ag = b.id ? await carregarAg(b.id) : null;
    if (!ag) return json({ erro: "agendamento não encontrado" }, 404);
    if (!doProprio(ag) && !["cancelar", "pdf"].includes(b.acao)) return json({ erro: "Esta consulta é de outro profissional." }, 403);

    if (b.acao === "cancelar") {
      if (!b.motivo || String(b.motivo).trim().length < 3) return json({ erro: "Informe o motivo (fica no registro)." }, 400);
      const c = await cancelar(s, ag.id, `profissional:${prof.id}`, String(b.motivo));
      if (!c) return json({ erro: "Só é possível cancelar consulta marcada ou confirmada." }, 409);
      await audit("AGENDA_CANCELADA_EQUIPE", ag.id, { motivo: b.motivo });
      await avisarPaciente(c, "cancelamento");
      return json({ ok: true });
    }
    if (b.acao === "entrar") {
      if (!["marcado", "confirmado", "em_andamento"].includes(ag.status)) return json({ erro: `Consulta ${ag.status}.` }, 409);
      if (+agora < +new Date(ag.inicio) - 30 * 60000) return json({ erro: "A sala abre 30 minutos antes para o profissional." }, 409);
      const sala = await entrarNaSala(s, ag, { papel: "profissional", nome: identProf(prof) });
      let atendimentoId = ag.atendimento_id;
      if (!atendimentoId) {
        const { data: at, error } = await s.from("atendimentos").insert({ paciente_id: ag.paciente_id, profissional_id: ag.profissional_id, tarefa_id: ag.tarefa_id, modalidade: "video",
          dominio: ag.dominio, agendado_para: ag.inicio, inicio: agora.toISOString(), sala_provedor: sala.provedor, agendamento_id: ag.id, tecnologia: `vídeo (${sala.provedor}) pela plataforma ${MARCA.nome}` }).select("id").single();
        if (error) return json({ erro: error.message }, 400);
        atendimentoId = at!.id;
      }
      await s.from("agendamentos").update({ status: "em_andamento", atendimento_id: atendimentoId, profissional_entrou_em: ag.profissional_entrou_em ?? agora.toISOString() }).eq("id", ag.id);
      const { data: at } = await s.from("atendimentos").select("*").eq("id", atendimentoId).single();
      return json({ url: sala.url, provedor: sala.provedor, atendimento: at, paciente_entrou_em: ag.paciente_entrou_em });
    }
    if (b.acao === "registro_salvar") {
      if (!ag.atendimento_id) return json({ erro: "Entre na consulta para abrir o registro." }, 409);
      const upd: Record<string, unknown> = {};
      for (const k of CAMPOS) if (b[k] !== undefined) upd[k] = b[k] === "" ? null : b[k];
      if (typeof upd.cid10 === "string") upd.cid10 = String(upd.cid10).split(/[;\s]+|,(?!\d)/).map((x) => x.trim()).filter(Boolean);
      if (Array.isArray(upd.cid10)) {
        const ok = (upd.cid10 as string[]).map((x) => ({ x, c: normalizarCid(x) }));
        const ruins = ok.filter((y) => !y.c).map((y) => y.x);
        if (ruins.length) return json({ erro: `CID-10 inexistente na tabela oficial: ${ruins.join(", ")}` }, 400);
        upd.cid10 = [...new Set(ok.map((y) => y.c))];
      }
      const { error } = await s.from("atendimentos").update(upd).eq("id", ag.atendimento_id);
      return error ? json({ erro: error.message.includes("assinado") ? "Registro já assinado: use um adendo." : error.message }, 400) : json({ ok: true, salvo_em: agora.toISOString() });
    }
    if (b.acao === "finalizar") {
      if (!ag.atendimento_id) return json({ erro: "Não há registro para assinar." }, 409);
      const { data: at } = await s.from("atendimentos").select("*").eq("id", ag.atendimento_id).single();
      if (at!.assinado_em) return json({ erro: "Registro já assinado." }, 409);
      if (!at!.conduta || String(at!.conduta).trim().length < 5) return json({ erro: "Preencha a conduta antes de finalizar." }, 400);
      if (ag.dominio === "medico" && !eMedico(prof)) return json({ erro: "Consulta médica é assinada pelo médico." }, 403);
      const fim = agora.toISOString();
      // Assinatura ICP-Brasil com o certificado do próprio profissional (se cadastrado); a senha não é guardada
      const { data: cert } = await s.from("certificados").select("id, vault_secret_id, titular, serial, emissor, valido_ate").eq("profissional_id", prof.id).eq("ativo", true).maybeSingle();
      let extra: Record<string, unknown> = { assinatura: { tipo: "simples", assinado_por: prof.id, assinado_em: fim } };
      if (cert) {
        if (typeof b.cert_senha !== "string" || !b.cert_senha) return json({ erro: "Digite a senha do seu certificado digital para assinar.", precisa_senha: true }, 400);
        if (new Date(cert.valido_ate) < agora) return json({ erro: "Seu certificado venceu. Envie o certificado renovado em Meu certificado." }, 400);
        const { data: pfxB64 } = await s.rpc("cert_ler", { p_secret: cert.vault_secret_id });
        const pfx = deB64(String(pfxB64 ?? ""));
        try { lerCertificado(pfx, b.cert_senha); } catch { return json({ erro: "Senha do certificado incorreta.", precisa_senha: true }, 400); }
        const { data: pac } = await s.from("pacientes").select("nome, data_nascimento, cpf").eq("id", ag.paciente_id).single();
        const cpf = String(pac?.cpf ?? "").replace(/\D/g, "");
        const pdf = await gerarPdfRegistro({
          clinica: MARCA.nome, endereco: MARCA.endereco.startsWith("[") ? undefined : MARCA.endereco, id: at!.id, modalidade: at!.modalidade,
          paciente: { nome: pac?.nome ?? "Paciente", nascimento: pac?.data_nascimento ?? null, cpf_mascarado: cpf.length === 11 ? `***.***.${cpf.slice(6, 9)}-${cpf.slice(9)}` : null },
          profissional: { nome: prof.nome, conselho: prof.conselho, registro: prof.registro, uf: prof.uf },
          inicio: at!.inicio, fim, agendado_para: at!.agendado_para, tecnologia: at!.tecnologia,
          campos: [
            { rotulo: "Motivo da consulta / queixa principal", texto: at!.queixa },
            { rotulo: "Anamnese", texto: at!.anamnese },
            { rotulo: "Dados informados pelo paciente", texto: Object.entries(at!.dados_informados ?? {}).map(([k, v]) => `${({ peso: "Peso (kg)", cintura: "Cintura (cm)", pa: "Pressão arterial" } as Record<string, string>)[k] ?? k}: ${v}`).join(" · ") },
            { rotulo: "Exame físico / observações", texto: at!.exame_fisico },
            { rotulo: "Hipóteses diagnósticas", texto: at!.hipoteses },
            { rotulo: "CID-10", texto: (at!.cid10 ?? []).join(", ") },
            { rotulo: "Conduta", texto: at!.conduta },
            { rotulo: "Orientações ao paciente", texto: at!.orientacoes },
            { rotulo: "Próximo retorno", texto: at!.proximo_retorno ? new Date(at!.proximo_retorno + "T12:00:00").toLocaleDateString("pt-BR") : null },
          ],
        });
        let assinado;
        try { assinado = await assinarPdf(pdf, pfx, b.cert_senha, { nome: prof.nome, local: `${MARCA.nome} Clínica Digital`, motivo: "Registro de atendimento por telemedicina" }); }
        catch (e) { console.error("assinatura", (e as Error).message); return json({ erro: "Não foi possível assinar o documento com o certificado." }, 500); }
        const caminho = `atendimentos/${ag.paciente_id}/${at!.id}.pdf`;
        const up = await s.storage.from("prontuario").upload(caminho, assinado.bytes, { contentType: "application/pdf", upsert: false });
        if (up.error) return json({ erro: "Falha ao guardar o PDF assinado: " + up.error.message }, 500);
        extra = { pdf_caminho: caminho, pdf_sha256: assinado.sha256, assinatura: { tipo: "icp", titular: cert.titular, serial: cert.serial, emissor: cert.emissor, certificado_id: cert.id, assinado_por: prof.id, assinado_em: fim } };
      }
      const { error } = await s.from("atendimentos").update({ fim, assinado_em: fim, ...extra }).eq("id", at!.id);
      if (error) return json({ erro: error.message }, 400);
      await s.from("agendamentos").update({ status: "realizado" }).eq("id", ag.id);
      if (ag.tarefa_id) await s.from("tarefas").update({ status: "concluida", concluida_em: fim }).eq("id", ag.tarefa_id);
      await audit("TELECONSULTA_ASSINADA", ag.id, { atendimento_id: at!.id, assinatura: (extra.assinatura as { tipo: string }).tipo, pdf_sha256: extra.pdf_sha256 ?? null });
      return json({ ok: true, assinatura: (extra.assinatura as { tipo: string }).tipo, aviso: cert ? null : "Registro travado com assinatura eletrônica simples. Cadastre o seu certificado ICP-Brasil em Meu certificado para assinar digitalmente." });
    }
    if (b.acao === "pdf") {
      if (!ag.atendimento_id) return json({ erro: "Sem registro." }, 404);
      const { data: at } = await s.from("atendimentos").select("pdf_caminho").eq("id", ag.atendimento_id).single();
      if (!at?.pdf_caminho) return json({ erro: "Este registro não tem PDF assinado com certificado." }, 404);
      const { data: blob, error: eb } = await s.storage.from("prontuario").download(at.pdf_caminho);
      if (eb || !blob) return json({ erro: "não foi possível abrir o PDF" }, 500);
      await audit("PDF_REGISTRO_ACESSADO", ag.id);
      return binario(await blob.arrayBuffer(), "application/pdf");
    }
    if (b.acao === "falta") {
      if (!["marcado", "confirmado", "em_andamento"].includes(ag.status)) return json({ erro: `Consulta ${ag.status}.` }, 409);
      if (+agora < +new Date(ag.inicio) + 10 * 60000) return json({ erro: "Espere pelo menos 10 minutos depois do horário para marcar falta." }, 409);
      await s.from("agendamentos").update({ status: "falta" }).eq("id", ag.id);
      await tarefaUnica(s, { paciente_id: ag.paciente_id, tipo: "retorno", dominio: ag.dominio, prioridade: "normal", sla_ate: new Date(agora.getTime() + 24 * 3600000).toISOString(),
        descricao: `Paciente não compareceu à teleconsulta de ${quandoExtenso(new Date(ag.inicio))}: oferecer novo horário.` }, "Paciente não compareceu");
      await audit("TELECONSULTA_FALTA", ag.id);
      const { data: pac } = await s.from("pacientes").select("id, wa_id, nome").eq("id", ag.paciente_id).single();
      const { data: conv } = await s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", ag.paciente_id).single();
      if (wa.dentroJanela24h(conv?.ultima_entrada_em)) {
        const t = "Sentimos sua falta na consulta de hoje. Quer marcar outro horário? Digite *consulta* que eu te mostro as opções.";
        const r = await wa.texto(pac!.wa_id, t);
        await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: t });
      }
      return json({ ok: true });
    }
    return json({ erro: "ação desconhecida" }, 400);
  } catch (e) {
    console.error(e);
    return json({ erro: String((e as Error).message ?? e) }, 500);
  }

  // Confirmação/cancelamento ao paciente: WhatsApp se a janela estiver aberta, e-mail sempre que houver.
  // deno-lint-ignore no-explicit-any
  async function avisarPaciente(a: any, tipo: "confirmacao" | "cancelamento") {
    const [{ data: pac }, { data: pr }, { data: conv }] = await Promise.all([
      s.from("pacientes").select("id, wa_id, nome, email").eq("id", a.paciente_id).single(),
      s.from("profissionais").select("nome, conselho, registro, uf").eq("id", a.profissional_id).single(),
      s.from("conversas").select("id, ultima_entrada_em").eq("paciente_id", a.paciente_id).single(),
    ]);
    if (wa.dentroJanela24h(conv?.ultima_entrada_em)) {
      const t = tipo === "confirmacao" ? textoConfirmacao(a, pr) : `Sua consulta de ${quandoExtenso(new Date(a.inicio))} foi cancelada pela equipe. Para marcar outro horário, digite *consulta*.`;
      const r = tipo === "confirmacao" ? await wa.ctaUrl(pac!.wa_id, t, "Sala da consulta", linkSala(a.token)) : await wa.texto(pac!.wa_id, t);
      await s.from("mensagens").insert({ conversa_id: conv!.id, direcao: "saida", autor: "sistema", wa_message_id: r.id, conteudo: t });
    }
    await emailConsulta(s, tipo, a, pac, pr);
  }
});
