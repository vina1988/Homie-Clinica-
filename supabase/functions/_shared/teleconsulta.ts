/**
 * Teleconsulta: horários livres, reserva, sala de vídeo e mensagens. Usado pela função `agenda`, pelo WhatsApp e pelo agendador.
 * Vídeo: Daily (VIDEO_PROVEDOR=daily + DAILY_API_KEY) ou Jitsi público (só desenvolvimento).
 * Privacidade: a sala recebe um código aleatório; o nome do paciente nunca vai para o provedor de vídeo. Sem gravação.
 */
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { gerarSlots, escolherOpcoes, quandoExtenso, type Slot, type CfgAgenda, dataBR } from "./agenda.ts";
import { modeloEmail, enviarEmail, emailValido } from "./email.ts";
import { MARCA } from "./marca.ts";

// deno-lint-ignore no-explicit-any
type S = SupabaseClient<any, any, any>;
export const PROVEDOR = Deno.env.get("VIDEO_PROVEDOR") ?? "jitsi";
export const SALA_URL_BASE = Deno.env.get("SALA_URL_BASE") ?? "https://clinica.healthops.com.br/sala.html";
export const linkSala = (token: string) => `${SALA_URL_BASE}#${token}`;
const ATIVOS = ["marcado", "confirmado", "em_andamento"];
const PAPEIS_DOMINIO: Record<string, string[]> = { medico: ["medico", "diretor_tecnico"], nutricional: ["nutricionista"], mental: ["psicologo"], fisico: ["educador_fisico"], enfermagem: ["enfermagem"], farmaceutico: ["farmaceutico"] };

export async function configAgenda(s: S) {
  const { data } = await s.from("agenda_config").select("*").eq("id", 1).single();
  return data as CfgAgenda & { link_abre_min: number; tolerancia_falta_min: number; lembrete_vespera: boolean; lembrete_1h: boolean; lembrete_link: boolean; lembrete_email: boolean; lembrete_whatsapp: boolean };
}

/** Horários livres de uma área. `equipe` ignora a antecedência mínima (a equipe pode encaixar). */
export async function horariosLivres(s: S, p: { dominio: string; agora?: Date; aPartirDe?: string; equipe?: boolean; profissional_id?: string }) {
  const agora = p.agora ?? new Date(), cfg = await configAgenda(s);
  const { data: profs } = await s.from("profissionais").select("id").eq("ativo", true).in("papel", PAPEIS_DOMINIO[p.dominio] ?? []);
  const ids = (profs ?? []).map((x: { id: string }) => x.id).filter((id: string) => !p.profissional_id || id === p.profissional_id);
  if (!ids.length) return { slots: [] as Slot[], cfg };
  const ate = new Date(agora.getTime() + (cfg.janela_dias + 2) * 86400000).toISOString();
  const [{ data: disp }, { data: bloq }, { data: ocup }, { data: fer }] = await Promise.all([
    s.from("disponibilidade").select("profissional_id, dia_semana, inicio, fim, duracao_min, ativo").eq("ativo", true).eq("dominio", p.dominio).in("profissional_id", ids),
    s.from("bloqueios_agenda").select("profissional_id, inicio, fim").in("profissional_id", ids).gte("fim", agora.toISOString()).lte("inicio", ate),
    s.from("agendamentos").select("profissional_id, inicio, fim").in("profissional_id", ids).in("status", ATIVOS).gte("fim", agora.toISOString()).lte("inicio", ate),
    s.from("feriados").select("data").gte("data", dataBR(agora)),
  ]);
  const slots = gerarSlots({ disp: disp ?? [], bloqueios: bloq ?? [], ocupados: ocup ?? [], feriados: new Set((fer ?? []).map((f: { data: string }) => f.data)),
    agora, cfg: p.equipe ? { ...cfg, antecedencia_dias_uteis: 0 } : cfg, aPartirDe: p.aPartirDe });
  return { slots, cfg };
}
export const opcoesParaPaciente = (slots: Slot[], n: number) => escolherOpcoes(slots, n);

/** Reserva um horário. Erros de choque viram mensagem amigável. */
export async function reservar(s: S, p: { paciente_id: string; profissional_id: string; inicio: Date; dominio: string; origem: "paciente" | "equipe"; tarefa_id?: string | null; equipe?: boolean }) {
  // Confere que o horário ainda está livre e dentro das regras (o paciente pode tocar numa lista antiga)
  const { slots } = await horariosLivres(s, { dominio: p.dominio, equipe: p.equipe, profissional_id: p.profissional_id, aPartirDe: dataBR(p.inicio) });
  const sl = slots.find((x) => +x.inicio === +p.inicio && x.profissional_id === p.profissional_id);
  if (!sl) return { erro: "ocupado" as const };
  const { data, error } = await s.from("agendamentos").insert({ paciente_id: p.paciente_id, profissional_id: p.profissional_id, dominio: p.dominio,
    inicio: sl.inicio.toISOString(), fim: sl.fim.toISOString(), origem: p.origem, tarefa_id: p.tarefa_id ?? null, sala_provedor: PROVEDOR }).select("*").single();
  if (error?.code === "23P01") return { erro: "ocupado" as const };
  if (error?.code === "23505") return { erro: "ja_tem" as const };
  if (error) return { erro: "falha" as const, detalhe: error.message };
  await s.from("convites_agenda").update({ status: "agendado" }).eq("paciente_id", p.paciente_id).eq("dominio", p.dominio).eq("status", "aberto");
  if (p.tarefa_id) await s.from("tarefas").update({ status: "em_andamento", descricao: `Teleconsulta marcada para ${quandoExtenso(sl.inicio)}` }).eq("id", p.tarefa_id);
  await s.from("pacientes").update({ etapa: "consulta_agendada" }).eq("id", p.paciente_id).in("etapa", ["aguardando_medico"]);
  return { agendamento: data };
}

export async function consultaAtiva(s: S, paciente_id: string, dominio?: string) {
  let q = s.from("agendamentos").select("*").eq("paciente_id", paciente_id).in("status", ["marcado", "confirmado"]).gte("fim", new Date().toISOString()).order("inicio").limit(1);
  if (dominio) q = q.eq("dominio", dominio);
  return (await q.maybeSingle()).data;
}

export async function cancelar(s: S, id: string, por: string, motivo: string) {
  const { data } = await s.from("agendamentos").update({ status: "cancelado", cancelado_em: new Date().toISOString(), cancelado_por: por, motivo_cancelamento: motivo })
    .eq("id", id).in("status", ["marcado", "confirmado"]).select("*").maybeSingle();
  return data;
}

// ---------- sala de vídeo ----------
async function daily(path: string, body: unknown) {
  const r = await fetch(`https://api.daily.co/v1/${path}`, { method: "POST", headers: { Authorization: `Bearer ${Deno.env.get("DAILY_API_KEY")}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`Daily: ${JSON.stringify(j).slice(0, 300)}`); return j;
}

/** Garante a sala do agendamento (criada só na primeira entrada) e devolve o link de quem entra. */
// deno-lint-ignore no-explicit-any
export async function entrarNaSala(s: S, ag: any, quem: { papel: "paciente" | "profissional"; nome: string }) {
  const exp = Math.floor(new Date(ag.fim).getTime() / 1000) + 3600;
  let nome = ag.sala_nome as string | null, url = ag.sala_url as string | null, prov = ag.sala_provedor ?? PROVEDOR;
  if (!nome) {
    nome = `${MARCA.prefixoSala}-${crypto.randomUUID().slice(0, 18)}`;
    if (prov === "daily") {
      const sala = await daily("rooms", { name: nome, privacy: "private", properties: { exp, enable_chat: true, enable_recording: false, enable_knocking: false, max_participants: 4, lang: "pt", enable_prejoin_ui: true } });
      url = sala.url;
    } else { prov = "jitsi"; url = `https://meet.jit.si/${nome}`; }
    await s.from("agendamentos").update({ sala_nome: nome, sala_url: url, sala_provedor: prov }).eq("id", ag.id);
  }
  if (prov === "daily") {
    const t = await daily("meeting-tokens", { properties: { room_name: nome, is_owner: quem.papel === "profissional", user_name: quem.nome, exp } });
    return { url: `${url}?t=${t.token}`, provedor: prov };
  }
  const cfgJ = `#userInfo.displayName=${encodeURIComponent(JSON.stringify(quem.nome))}&config.prejoinConfig.enabled=true&config.disableDeepLinking=true&config.defaultLanguage=%22ptBR%22`;
  return { url: `${url}${cfgJ}`, provedor: prov };
}

// ---------- textos ----------
// deno-lint-ignore no-explicit-any
export const identProf = (p: any) => `${p.nome}${p.registro ? ` (${p.conselho ?? "CRM"} ${p.registro}${p.uf ? "-" + p.uf : ""})` : ""}`;

// deno-lint-ignore no-explicit-any
export function textoConfirmacao(ag: any, prof: any) {
  return `Consulta por vídeo marcada ✓\n\n*${quandoExtenso(new Date(ag.inicio))}* (horário de Brasília), com ${identProf(prof)}.\n\nNo dia, use o botão abaixo: a sala abre ${10} minutos antes. Não precisa instalar nada; vale ter à mão a balança e, se possível, uma fita métrica.\n\nPara remarcar ou cancelar, digite *consulta*.`;
}

// deno-lint-ignore no-explicit-any
export async function emailConsulta(s: S, tipo: "confirmacao" | "vespera" | "link" | "cancelamento", ag: any, pac: any, prof: any) {
  if (!emailValido(pac.email)) return { status: "sem_email" };
  const primeiro = String(pac.nome ?? "").split(" ")[0] || "Olá";
  const quando = quandoExtenso(new Date(ag.inicio));
  const M = {
    confirmacao: { assunto: `Consulta marcada: ${quando}`, titulo: "Sua consulta por vídeo está marcada", p: [`${primeiro}, sua consulta com ${identProf(prof)} será ${quando} (horário de Brasília).`, "No dia, entre pelo botão abaixo. A sala abre 10 minutos antes e funciona no navegador do celular ou do computador, sem instalar nada."] },
    vespera: { assunto: `Lembrete: sua consulta é ${quando}`, titulo: "Lembrete da sua consulta", p: [`${primeiro}, passando para lembrar da sua consulta com ${identProf(prof)}: ${quando}.`, "Se não puder comparecer, avise pelo WhatsApp da clínica (digite *consulta*) para liberar o horário."] },
    link: { assunto: "Sua consulta começa em instantes", titulo: "A sala da sua consulta já está aberta", p: [`${primeiro}, sua consulta com ${identProf(prof)} começa às ${quando.split("às ")[1]}.`, "Procure um lugar reservado, com boa luz e internet estável."] },
    cancelamento: { assunto: "Consulta cancelada", titulo: "Sua consulta foi cancelada", p: [`${primeiro}, a consulta de ${quando} foi cancelada.`, "Para marcar outro horário, digite *consulta* no WhatsApp da clínica."] },
  }[tipo];
  const { html, texto } = modeloEmail({ titulo: M.titulo, paragrafos: M.p, botao: tipo === "cancelamento" ? undefined : { rotulo: "Entrar na sala da consulta", url: linkSala(ag.token) } });
  return enviarEmail(s, { para: pac.email, assunto: M.assunto, html, texto, paciente_id: pac.id, tipo: `consulta_${tipo}`, ref_id: ag.id });
}
