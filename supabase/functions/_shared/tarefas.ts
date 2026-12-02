// Tarefa única por paciente e assunto: evita a fila com várias tarefas iguais (laudos em lote, faltas repetidas,
// reengajamentos seguidos). A aberta é atualizada com a novidade, sobe de prioridade e encurta o prazo quando preciso.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const PESO: Record<string, number> = { baixa: 0, normal: 1, alta: 2, urgente: 3 };

export interface NovaTarefa {
  paciente_id: string; tipo: string; descricao: string; prioridade?: string; sla_ate?: string; dominio?: string | null;
  avaliacao_id?: string | null; resolucao?: Record<string, unknown> | null;
}

// deno-lint-ignore no-explicit-any
export async function tarefaUnica(s: SupabaseClient<any, any, any>, t: NovaTarefa, assunto: string): Promise<{ id: string; atualizada: boolean }> {
  const { data: ja } = await s.from("tarefas").select("id, descricao, prioridade, sla_ate").eq("paciente_id", t.paciente_id).eq("tipo", t.tipo)
    .in("status", ["aberta", "em_andamento"]).like("descricao", `${assunto}%`).order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (!ja) {
    const { data } = await s.from("tarefas").insert({ prioridade: "normal", ...t }).select("id").single();
    return { id: data?.id, atualizada: false };
  }
  const hora = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  const base = String(ja.descricao).split("\n— Atualizado")[0];
  const novidade = t.descricao === base ? "nova ocorrência" : t.descricao;
  const upd: Record<string, unknown> = { descricao: `${base}\n— Atualizado às ${hora}: ${novidade}`.slice(0, 2000) };
  if ((PESO[t.prioridade ?? "normal"] ?? 1) > (PESO[ja.prioridade] ?? 1)) upd.prioridade = t.prioridade;
  if (t.sla_ate && (!ja.sla_ate || +new Date(t.sla_ate) < +new Date(ja.sla_ate))) upd.sla_ate = t.sla_ate;
  await s.from("tarefas").update(upd).eq("id", ja.id);
  return { id: ja.id, atualizada: true };
}
