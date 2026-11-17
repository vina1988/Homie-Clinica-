-- Kanban do funil: cada paciente é um card, com duas dimensões
--   1) fase do tratamento (a "coluna" principal da jornada clínica)
--   2) estágio de engajamento (calculado pelo comportamento no WhatsApp)
-- e uma "próxima melhor ação" para a equipe. Nada aqui decide conduta clínica.

create table if not exists clinica.kanban_movimentos (
  id bigint generated always as identity primary key,
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  de text, para text not null, motivo text, ator uuid, criado_em timestamptz not null default now()
);
alter table clinica.kanban_movimentos enable row level security;
create policy km_le on clinica.kanban_movimentos for select to authenticated using (clinica.meu_papel() is not null);
grant select on clinica.kanban_movimentos to authenticated;
grant all on clinica.kanban_movimentos to service_role;

create or replace view clinica.v_kanban with (security_invoker = true) as
with b as (
  select p.id, p.nome, p.wa_id, p.etapa, p.created_at, p.data_inicio_tratamento, p.presencial_indicada,
    (select pr.nome from clinica.profissionais pr where pr.id = p.medico_responsavel) as medico,
    (select max(m.created_at) from clinica.mensagens m join clinica.conversas c on c.id = m.conversa_id
       where c.paciente_id = p.id and m.direcao = 'entrada') as ultima_resposta,
    (select m.conteudo from clinica.mensagens m join clinica.conversas c on c.id = m.conversa_id
       where c.paciente_id = p.id order by m.created_at desc limit 1) as ultima_mensagem,
    (select c.modo from clinica.conversas c where c.paciente_id = p.id) as modo_conversa,
    (select c.estado from clinica.conversas c where c.paciente_id = p.id) as estado_conversa,
    (select count(*) from clinica.seguimentos s where s.paciente_id = p.id and s.tipo = 'checkin_semanal'
       and s.status = 'respondido' and s.respondido_em > now() - interval '28 days') as checkins_respondidos_28d,
    (select count(*) from clinica.seguimentos s where s.paciente_id = p.id and s.tipo = 'checkin_semanal'
       and s.status in ('enviado','sem_resposta') and s.enviado_em between now() - interval '28 days' and now() - interval '48 hours') as checkins_perdidos_28d,
    (select a.imc from clinica.avaliacoes a where a.paciente_id = p.id order by a.created_at desc limit 1) as imc,
    (select a.rota from clinica.avaliacoes a where a.paciente_id = p.id order by a.created_at desc limit 1) as rota,
    (select a.cenarios from clinica.avaliacoes a where a.paciente_id = p.id order by a.created_at desc limit 1) as cenarios,
    (select m.valor from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'peso' order by m.medido_em asc limit 1) as peso_inicial,
    (select m.valor from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'peso' order by m.medido_em desc limit 1) as peso_atual,
    (select m.valor from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'humor' order by m.medido_em desc limit 1) as humor,
    (select r.farmaco from clinica.receitas r where r.paciente_id = p.id order by r.created_at desc limit 1) as farmaco,
    (select r.assinada_em + make_interval(days => r.validade_dias) from clinica.receitas r where r.paciente_id = p.id order by r.created_at desc limit 1) as receita_vence_em,
    (select count(*) from clinica.tarefas t where t.paciente_id = p.id and t.status in ('aberta','em_andamento')) as tarefas_abertas,
    (select t.prioridade from clinica.tarefas t where t.paciente_id = p.id and t.status in ('aberta','em_andamento')
       order by case t.prioridade when 'urgente' then 0 when 'alta' then 1 when 'normal' then 2 else 3 end limit 1) as prioridade_max,
    (select bool_or(t.sla_ate < now()) from clinica.tarefas t where t.paciente_id = p.id and t.status in ('aberta','em_andamento')) as sla_estourado,
    (select count(*) from clinica.eventos_adversos e where e.paciente_id = p.id and e.created_at > now() - interval '30 days') as eventos_30d,
    (select coalesce(sum(e.pontos), 0) from clinica.engajamento e where e.paciente_id = p.id) as pontos,
    (select s.tipo || '|' || s.agendado_para from clinica.seguimentos s where s.paciente_id = p.id and s.status = 'agendado' order by s.agendado_para limit 1) as proximo,
    (select count(*) = 0 from (values ('lgpd_dados_saude'), ('telessaude')) v(t)
       where not exists (select 1 from clinica.consentimentos c where c.paciente_id = p.id and c.tipo::text = v.t and c.aceito)) as consentimentos_ok
  from clinica.pacientes p
), c as (
  select b.*,
    floor(extract(epoch from now() - b.data_inicio_tratamento::timestamptz) / 604800)::int as semanas_tratamento,
    floor(extract(epoch from now() - coalesce(b.ultima_resposta, b.created_at)) / 86400)::int as dias_sem_resposta,
    case when b.peso_inicial > 0 then round(100 * (b.peso_inicial - b.peso_atual) / b.peso_inicial, 1) end as perda_pct
  from b
)
select c.*,
  -- Fase do tratamento (colunas do funil clínico)
  case
    when c.etapa in ('novo','consentimento','triagem') then '1_triagem'
    when c.etapa = 'aguardando_medico' then '2_avaliacao_medica'
    when c.etapa = 'consulta_agendada' then '3_consulta'
    when c.etapa = 'em_tratamento' and coalesce(c.semanas_tratamento, 0) < 4 then '4_inicio'
    when c.etapa = 'em_tratamento' and c.semanas_tratamento < 16 then '5_titulacao'
    when c.etapa = 'em_tratamento' then '6_resposta'
    when c.etapa = 'manutencao' then '7_manutencao'
    when c.etapa = 'pausado' then '8_pausado'
    when c.etapa in ('nao_elegivel','bloqueado') then '9_sem_farmaco'
    else '10_encerrado'
  end as fase,
  -- Estágio de engajamento (colunas do funil de relacionamento)
  case
    when c.etapa = 'encerrado' then '5_encerrado'
    when c.dias_sem_resposta > 30 then '4_inativo'
    when c.dias_sem_resposta > 14 or c.checkins_perdidos_28d >= 2 then '3_em_risco'
    when c.dias_sem_resposta > 7 or c.checkins_perdidos_28d = 1
      or (c.etapa in ('triagem','consentimento') and c.dias_sem_resposta >= 1)
      or coalesce(c.humor, 10) <= 4 then '2_atencao'
    else '1_engajado'
  end as engajamento,
  -- Próxima melhor ação (para a equipe; nunca conduta clínica automática)
  case
    when c.prioridade_max = 'urgente' then 'Atender urgência agora'
    when c.modo_conversa = 'humano' then 'Responder o paciente (conversa com a equipe)'
    when c.etapa = 'aguardando_medico' then 'Revisão médica da avaliação'
    when c.etapa in ('triagem','consentimento') and c.dias_sem_resposta >= 1 then 'Lembrar de concluir a avaliação'
    when c.dias_sem_resposta > 30 then 'Contato humano de reativação'
    when c.dias_sem_resposta > 14 or c.checkins_perdidos_28d >= 2 then 'Reengajamento ativo (mensagem + ligação)'
    when coalesce(c.humor, 10) <= 4 then 'Oferecer psicologia'
    when c.receita_vence_em < now() + interval '10 days' then 'Renovar receita (revisão médica)'
    when c.presencial_indicada then 'Agendar atendimento presencial'
    when c.etapa = 'em_tratamento' and c.semanas_tratamento >= 12 and coalesce(c.perda_pct, 0) < 5 then 'Revisar resposta ao tratamento'
    when c.etapa = 'em_tratamento' and c.perda_pct >= 10 then 'Discutir manutenção'
    else 'Seguir jornada automática'
  end as proxima_acao
from c;

grant select on clinica.v_kanban to authenticated;
grant all on clinica.v_kanban to service_role;
