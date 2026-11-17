-- v0.4: evolução de peso e sintomas
--  • intensidade do sintoma no check-in (1 pouco · 2 atrapalhou o dia · 3 impediu a rotina)
--  • v_kanban ganha nadir, reganho, ritmo de perda e sintoma persistente
--  • clinica.serie_paciente(): série para o gráfico da ficha
--  • clinica.v_tarefas: lista operacional de tarefas (abertas e concluídas há até 7 dias)
-- Limiares (propostos; validar com a direção clínica): reganho ≥ 2% do nadir; perda > 1,5%/semana; sintoma GI em ≥ 2 semanas.

alter table clinica.eventos_adversos add column if not exists intensidade smallint check (intensidade between 1 and 3);

drop view if exists clinica.v_kanban;
create view clinica.v_kanban with (security_invoker = true) as
with b as (
  select p.id, p.nome, p.wa_id, p.etapa, p.created_at, p.data_inicio_tratamento, p.presencial_indicada, p.canal,
    (select cn.nome from clinica.canais cn where cn.codigo = p.canal) as canal_nome,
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
    (select max(m.medido_em) from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'peso') as ultimo_peso_em,
    (select min(m.valor) from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'peso') as peso_nadir,
    (select count(*) from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'peso') as n_pesagens,
    (select m.valor from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'humor' order by m.medido_em desc limit 1) as humor,
    (select r.farmaco from clinica.receitas r where r.paciente_id = p.id order by r.created_at desc limit 1) as farmaco,
    (select d.dose_mg from clinica.doses d where d.paciente_id = p.id and d.dose_mg > 0 order by d.aplicada_em desc limit 1) as dose_atual_mg,
    (select r.assinada_em + make_interval(days => r.validade_dias) from clinica.receitas r where r.paciente_id = p.id order by r.created_at desc limit 1) as receita_vence_em,
    (select count(*) from clinica.tarefas t where t.paciente_id = p.id and t.status in ('aberta','em_andamento')) as tarefas_abertas,
    (select t.prioridade from clinica.tarefas t where t.paciente_id = p.id and t.status in ('aberta','em_andamento')
       order by case t.prioridade when 'urgente' then 0 when 'alta' then 1 when 'normal' then 2 else 3 end limit 1) as prioridade_max,
    (select bool_or(t.sla_ate < now()) from clinica.tarefas t where t.paciente_id = p.id and t.status in ('aberta','em_andamento')) as sla_estourado,
    (select count(*) from clinica.eventos_adversos e where e.paciente_id = p.id and e.created_at > now() - interval '30 days') as eventos_30d,
    (select count(distinct floor(extract(epoch from now() - e.created_at) / 604800)) from clinica.eventos_adversos e
       where e.paciente_id = p.id and e.created_at > now() - interval '21 days'
         and e.codigo in ('nausea_leve','constipacao','diarreia_leve','vomitos_persistentes')) as semanas_sintoma_gi_21d,
    (select max(e.intensidade) from clinica.eventos_adversos e where e.paciente_id = p.id and e.created_at > now() - interval '14 days') as intensidade_max_14d,
    (select coalesce(sum(e.pontos), 0) from clinica.engajamento e where e.paciente_id = p.id) as pontos,
    (select s.tipo || '|' || s.agendado_para from clinica.seguimentos s where s.paciente_id = p.id and s.status = 'agendado' order by s.agendado_para limit 1) as proximo,
    (select count(*) = 0 from (values ('lgpd_dados_saude'), ('telessaude')) v(t)
       where not exists (select 1 from clinica.consentimentos c where c.paciente_id = p.id and c.tipo::text = v.t and c.aceito)) as consentimentos_ok
  from clinica.pacientes p
), r as (
  -- peso de referência: o último medido pelo menos 21 dias antes da última pesagem
  select b.*, ref.valor as peso_ref, ref.medido_em as peso_ref_em
  from b left join lateral (
    select m.valor, m.medido_em from clinica.medidas m
    where m.paciente_id = b.id and m.tipo = 'peso' and m.medido_em <= b.ultimo_peso_em - interval '21 days'
    order by m.medido_em desc limit 1) ref on true
), c as (
  select r.*,
    floor(extract(epoch from now() - r.data_inicio_tratamento::timestamptz) / 604800)::int as semanas_tratamento,
    floor(extract(epoch from now() - coalesce(r.ultima_resposta, r.created_at)) / 86400)::int as dias_sem_resposta,
    case when r.peso_inicial > 0 then round(100 * (r.peso_inicial - r.peso_atual) / r.peso_inicial, 1) end as perda_pct,
    case when r.n_pesagens > 2 and r.peso_nadir > 0 then round(100 * (r.peso_atual - r.peso_nadir) / r.peso_nadir, 1) else 0 end as reganho_pct,
    case when r.peso_ref > 0 then round(100 * (r.peso_ref - r.peso_atual) / r.peso_ref
      / greatest(extract(epoch from r.ultimo_peso_em - r.peso_ref_em) / 604800, 1), 2) end as ritmo_pct_semana
  from r
)
select c.id, c.nome, c.wa_id, c.etapa, c.canal, c.canal_nome, c.created_at, c.data_inicio_tratamento, c.presencial_indicada, c.medico, c.ultima_resposta, c.ultima_mensagem,
  c.modo_conversa, c.estado_conversa, c.checkins_respondidos_28d, c.checkins_perdidos_28d, c.imc, c.rota, c.cenarios, c.peso_inicial, c.peso_atual,
  c.ultimo_peso_em, c.peso_nadir, c.humor, c.farmaco, c.dose_atual_mg, c.receita_vence_em, c.tarefas_abertas, c.prioridade_max, c.sla_estourado,
  c.eventos_30d, c.semanas_sintoma_gi_21d, c.intensidade_max_14d, c.pontos, c.proximo, c.consentimentos_ok,
  c.semanas_tratamento, c.dias_sem_resposta, c.perda_pct, c.reganho_pct, c.ritmo_pct_semana,
  (c.reganho_pct >= 2) as alerta_reganho,
  (coalesce(c.ritmo_pct_semana, 0) > 1.5) as alerta_perda_rapida,
  (c.semanas_sintoma_gi_21d >= 2 or coalesce(c.intensidade_max_14d, 0) >= 3) as alerta_sintoma,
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
  case
    when c.etapa = 'encerrado' then '5_encerrado'
    when c.dias_sem_resposta > 30 then '4_inativo'
    when c.dias_sem_resposta > 14 or c.checkins_perdidos_28d >= 2 then '3_em_risco'
    when c.dias_sem_resposta > 7 or c.checkins_perdidos_28d = 1
      or (c.etapa in ('triagem','consentimento') and c.dias_sem_resposta >= 1)
      or coalesce(c.humor, 10) <= 4 then '2_atencao'
    else '1_engajado'
  end as engajamento,
  case
    when c.prioridade_max = 'urgente' then 'Atender urgência agora'
    when c.modo_conversa = 'humano' then 'Responder o paciente (conversa com a equipe)'
    when c.etapa = 'aguardando_medico' then 'Revisão médica da avaliação'
    when coalesce(c.intensidade_max_14d, 0) >= 3 then 'Falar com o paciente: sintoma impediu a rotina'
    when c.reganho_pct >= 2 then 'Revisar reganho de peso'
    when coalesce(c.ritmo_pct_semana, 0) > 1.5 then 'Revisar ritmo de perda (dose, proteína, treino de força)'
    when c.semanas_sintoma_gi_21d >= 2 then 'Sintoma persistente: não subir o degrau'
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

-- Lista operacional de tarefas
create or replace view clinica.v_tarefas with (security_invoker = true) as
select t.id, t.tipo, t.dominio, t.prioridade, t.status, t.sla_ate, t.created_at, t.concluida_em, t.descricao, t.avaliacao_id,
  (t.sla_ate < now() and t.status in ('aberta','em_andamento')) as sla_estourado,
  pr.nome as responsavel, p.id as paciente_id, p.nome, p.etapa, p.wa_id, p.canal
from clinica.tarefas t
join clinica.pacientes p on p.id = t.paciente_id
left join clinica.profissionais pr on pr.id = t.atribuida_a
where t.status in ('aberta','em_andamento') or t.concluida_em > now() - interval '7 days';
grant select on clinica.v_tarefas to authenticated;
grant all on clinica.v_tarefas to service_role;

-- Série para o gráfico da ficha (peso, humor, doses, sintomas, marcos)
create or replace function clinica.serie_paciente(pid uuid) returns jsonb
language sql stable set search_path = clinica, public as $$
  select jsonb_build_object(
    'inicio', (select data_inicio_tratamento from clinica.pacientes where id = pid),
    'pesos', coalesce((select jsonb_agg(jsonb_build_object('t', medido_em, 'v', valor) order by medido_em) from clinica.medidas where paciente_id = pid and tipo = 'peso'), '[]'),
    'humor', coalesce((select jsonb_agg(jsonb_build_object('t', medido_em, 'v', valor) order by medido_em) from clinica.medidas where paciente_id = pid and tipo = 'humor'), '[]'),
    'doses', coalesce((select jsonb_agg(jsonb_build_object('t', aplicada_em, 'mg', dose_mg) order by aplicada_em) from clinica.doses where paciente_id = pid), '[]'),
    'sintomas', coalesce((select jsonb_agg(jsonb_build_object('t', created_at, 'codigo', codigo, 'gravidade', gravidade, 'intensidade', intensidade) order by created_at) from clinica.eventos_adversos where paciente_id = pid), '[]'),
    'atendimentos', coalesce((select jsonb_agg(jsonb_build_object('t', coalesce(assinado_em, created_at), 'modalidade', modalidade, 'conduta', conduta) order by created_at) from clinica.atendimentos where paciente_id = pid), '[]'),
    'movimentos', coalesce((select jsonb_agg(jsonb_build_object('t', criado_em, 'de', de, 'para', para, 'motivo', motivo) order by criado_em) from clinica.kanban_movimentos where paciente_id = pid), '[]'),
    'checkins', coalesce((select jsonb_agg(jsonb_build_object('t', agendado_para, 'status', status) order by agendado_para) from clinica.seguimentos where paciente_id = pid and tipo = 'checkin_semanal'), '[]')
  )
$$;
grant execute on function clinica.serie_paciente(uuid) to authenticated, service_role;

-- Séries semanais dos pacientes de demonstração (curva de perda, doses por degrau, sintomas com intensidade)
create or replace function clinica.semear_series_demo() returns void
language plpgsql security definer set search_path = clinica, public, extensions as $$
declare
  r record; k int; s int; w numeric; ultimo int; dose numeric; ini timestamptz; degraus numeric[]; nadir_sem int;
begin
  -- cenários: Eduardo com perda rápida (4 semanas), Igor com reganho na manutenção
  update clinica.pacientes set data_inicio_tratamento = (now() - interval '4 weeks')::date where nome = 'Eduardo Demo' and wa_id like '5500099%';
  for r in select p.id, p.nome, p.data_inicio_tratamento as di, k2.peso_inicial,
                  case p.nome when 'Eduardo Demo' then 102.6 when 'Igor Demo' then 96.4 else k2.peso_atual end as peso_atual, k2.dias_sem_resposta as dias,
                  (select farmaco from clinica.receitas where paciente_id = p.id limit 1) as farmaco
           from clinica.pacientes p join clinica.v_kanban k2 on k2.id = p.id
           where p.wa_id like '5500099%' and p.data_inicio_tratamento is not null
  loop
    ini := r.di::timestamptz;
    s := floor(extract(epoch from now() - ini) / 604800);
    ultimo := floor(extract(epoch from (now() - make_interval(days => r.dias)) - ini) / 604800);   -- última semana com resposta
    delete from clinica.medidas where paciente_id = r.id and tipo in ('peso','humor');
    delete from clinica.doses where paciente_id = r.id;
    degraus := case r.farmaco when 'tirzepatida' then array[2.5,5,7.5,10,12.5,15] else array[0.25,0.5,1,1.7,2.4] end;
    nadir_sem := case when r.nome = 'Igor Demo' then ultimo - 5 else ultimo end;
    for k in 0..ultimo loop
      -- perda com desaceleração exponencial até o nadir; Igor reganha depois do nadir
      if k <= nadir_sem then
        w := r.peso_inicial - (r.peso_inicial - case when r.nome = 'Igor Demo' then 93.0 else r.peso_atual end)
             * (1 - exp(-k / 9.0)) / nullif(1 - exp(-greatest(nadir_sem, 1) / 9.0), 0);
      else
        w := 93.0 + (r.peso_atual - 93.0) * (k - nadir_sem)::numeric / greatest(ultimo - nadir_sem, 1);
      end if;
      if k = 0 then w := r.peso_inicial; end if;
      if k = ultimo then w := r.peso_atual; end if;
      insert into clinica.medidas (paciente_id, tipo, valor, unidade, medido_em)
        values (r.id, 'peso', round((w + case when k in (0, ultimo) then 0 else 0.3 * sin(k * 1.7) end)::numeric, 1), 'kg', ini + make_interval(days => k * 7));
      insert into clinica.medidas (paciente_id, tipo, valor, medido_em)
        values (r.id, 'humor', case r.nome when 'Juliana Demo' then greatest(3, 8 - k) when 'Fernanda Demo' then 6 when 'Helena Demo' then 8 + (k % 2) else 7 end, ini + make_interval(days => k * 7));
      -- dose do degrau (4 semanas cada); Juliana segura no 2º degrau
      dose := degraus[least(k / 4 + 1, case when r.nome = 'Juliana Demo' then 2 else array_length(degraus, 1) end)];
      if not (r.nome = 'Gustavo Demo' and k in (7, 13)) then
        insert into clinica.doses (paciente_id, dose_mg, aplicada_em, fonte) values (r.id, dose, ini + make_interval(days => k * 7), 'demo');
      end if;
    end loop;
  end loop;
  delete from clinica.eventos_adversos where paciente_id in (select id from clinica.pacientes where wa_id like '5500099%');
  -- sintomas com intensidade
  insert into clinica.eventos_adversos (paciente_id, codigo, gravidade, intensidade, conduta, created_at)
  select p.id, x.codigo, 'leve'::clinica.gravidade, x.intensidade, 'Medidas dietéticas; manter o degrau', p.data_inicio_tratamento::timestamptz + make_interval(days => x.semana * 7)
  from clinica.pacientes p join (values
    ('Eduardo Demo', 1, 'nausea_leve', 1), ('Eduardo Demo', 3, 'nausea_leve', 1),
    ('Juliana Demo', 4, 'nausea_leve', 1), ('Juliana Demo', 5, 'nausea_leve', 2), ('Juliana Demo', 5, 'constipacao', 2), ('Juliana Demo', 6, 'nausea_leve', 2),
    ('Helena Demo', 9, 'constipacao', 1), ('Gustavo Demo', 5, 'reacao_local', 1), ('Fernanda Demo', 4, 'diarreia_leve', 1)
  ) as x(nome, semana, codigo, intensidade) on x.nome = p.nome
  where p.wa_id like '5500099%';
  -- Juliana: check-in desta semana com sintomas para a regra de persistência
  update clinica.eventos_adversos set created_at = now() - interval '2 days'
   where paciente_id = (select id from clinica.pacientes where nome = 'Juliana Demo' and wa_id like '5500099%') and created_at > now() - interval '5 days';
end $$;
revoke all on function clinica.semear_series_demo() from public, anon, authenticated;
grant execute on function clinica.semear_series_demo() to service_role;

-- Demonstração completa: pacientes (0006) + séries semanais
create or replace function clinica.semear_demo_completo() returns int
language plpgsql security definer set search_path = clinica, public, extensions as $$
declare n int;
begin
  n := clinica.semear_demo();
  perform clinica.semear_series_demo();
  -- metade dos pacientes de demonstração vem do parceiro, para testar o filtro por origem
  update clinica.pacientes set canal = 'bolt', encaminhado_em = created_at
   where wa_id like '5500099%' and (('x' || substr(md5(wa_id), 1, 2))::bit(8)::int % 2) = 0;
  return n;
end $$;
revoke all on function clinica.semear_demo_completo() from public, anon, authenticated;
grant execute on function clinica.semear_demo_completo() to service_role;
select clinica.semear_demo_completo();
