-- v0.11: jornada com desvios do padrão ouro — salvaguardas, TCLE de uso fora da bula e indicadores por coorte.
alter type clinica.tipo_consentimento add value if not exists 'uso_fora_da_bula';

create table if not exists clinica.salvaguardas_registro (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  avaliacao_id uuid not null references clinica.avaliacoes(id) on delete cascade,
  salvaguarda text not null,
  observacao text,                 -- justificativa clínica, quando a salvaguarda é texto
  profissional_id uuid references clinica.profissionais(id),
  cumprida_em timestamptz not null default now(),
  unique (avaliacao_id, salvaguarda)
);
alter table clinica.salvaguardas_registro enable row level security;
drop policy if exists sg_le on clinica.salvaguardas_registro;
create policy sg_le on clinica.salvaguardas_registro for select to authenticated using (clinica.e_clinico());

drop function if exists clinica.indicadores(text);
create or replace function clinica.indicadores(p_canal text default null, p_coorte text default null) returns jsonb
language sql stable security definer set search_path = clinica, public as $$
with k as (
  select v.*, p.faixa_flexibilizada, p.exige_presencial_periodica, p.ultima_presencial_em, p.data_inicio_tratamento as inicio_trat
  from clinica.v_kanban v join clinica.pacientes p on p.id = v.id
  where (p_canal is null or v.canal = p_canal)
    and (p_coorte is null or (p_coorte = 'flexibilizada') = p.faixa_flexibilizada)
), trat as (  -- pacientes com pelo menos 2 pesagens (desfecho calculável)
  select k.*, (k.peso_inicial - k.peso_atual) as kg,
    case when k.imc is not null and k.peso_inicial > 0 then round((k.imc * k.peso_atual / k.peso_inicial)::numeric, 1) end as imc_atual
  from k where k.peso_inicial is not null and k.peso_atual is not null
    and (select count(*) from clinica.medidas m where m.paciente_id = k.id and m.tipo = 'peso') >= 2
), pac as (select id from k), curva as (
  select floor(extract(epoch from m.medido_em - p.data_inicio_tratamento::timestamptz) / 604800)::int as semana,
    round(avg(100 * (k.peso_inicial - m.valor) / k.peso_inicial)::numeric, 1) as perda_media_pct, count(distinct m.paciente_id) as n
  from clinica.medidas m join clinica.pacientes p on p.id = m.paciente_id join k on k.id = m.paciente_id
  where m.tipo = 'peso' and p.data_inicio_tratamento is not null and k.peso_inicial > 0 and m.medido_em >= p.data_inicio_tratamento
  group by 1
)
select jsonb_build_object(
  'gerado_em', now(),
  'canal', p_canal,
  'coorte', p_coorte,
  -- Coorte flexibilizada (IMC 27–29,9 sem comorbidade, fora da bula) × coorte da bula: a política se sustenta se a primeira não for pior.
  'coortes', (select coalesce(jsonb_agg(jsonb_build_object(
      'coorte', c.coorte, 'pacientes', c.n, 'com_desfecho', c.nd, 'perda_media_pct', c.perda, 'pct_perda_5', c.p5,
      'resposta_12s_pct_5', c.r12, 'eventos_graves_90d', c.eg, 'eventos_graves_por_100', case when c.n > 0 then round(100.0 * c.eg / c.n, 1) end,
      'abandono', c.ab) order by c.coorte), '[]') from (
    select case when k.faixa_flexibilizada then 'flexibilizada' else 'bula' end coorte, count(*) n,
      count(*) filter (where t.id is not null) nd,
      round(avg(t.perda_pct)::numeric, 1) perda,
      round(100.0 * count(*) filter (where t.perda_pct >= 5) / nullif(count(t.id), 0), 0) p5,
      round(100.0 * count(*) filter (where t.perda_pct >= 5 and t.semanas_tratamento >= 12) / nullif(count(*) filter (where t.semanas_tratamento >= 12), 0), 0) r12,
      sum((select count(*) from clinica.eventos_adversos e where e.paciente_id = k.id and e.created_at > now() - interval '90 days' and e.gravidade::text in ('grave','sinal_alerta'))) eg,
      count(*) filter (where k.etapa::text = 'encerrado' or k.engajamento in ('4_inativo','5_encerrado')) ab
    from k left join trat t on t.id = k.id
    where k.etapa::text not in ('novo','consentimento','triagem','nao_elegivel','bloqueado')
    group by 1) c),
  'clinico', jsonb_build_object(
    'pacientes_em_tratamento', (select count(*) from k where etapa in ('em_tratamento','manutencao')),
    'pacientes_com_desfecho', (select count(*) from trat),
    'kg_perdidos_total', (select round(coalesce(sum(greatest(kg, 0)), 0)::numeric, 1) from trat),
    'kg_perdidos_medio', (select round(avg(kg)::numeric, 1) from trat),
    'perda_media_pct', (select round(avg(perda_pct)::numeric, 1) from trat),
    'pct_perda_5', (select round(100.0 * count(*) filter (where perda_pct >= 5) / nullif(count(*), 0), 0) from trat),
    'pct_perda_10', (select round(100.0 * count(*) filter (where perda_pct >= 10) / nullif(count(*), 0), 0) from trat),
    'pct_perda_15', (select round(100.0 * count(*) filter (where perda_pct >= 15) / nullif(count(*), 0), 0) from trat),
    'resposta_12s', (select jsonb_build_object('n', count(*), 'pct_5', round(100.0 * count(*) filter (where perda_pct >= 5) / nullif(count(*), 0), 0))
                     from trat where semanas_tratamento >= 12),
    'imc_medio_inicial', (select round(avg(imc)::numeric, 1) from trat where imc is not null),
    'imc_medio_atual', (select round(avg(imc_atual)::numeric, 1) from trat where imc_atual is not null),
    'reganho', (select count(*) from trat where alerta_reganho),
    'perda_rapida', (select count(*) from trat where alerta_perda_rapida),
    'faixas', (select jsonb_agg(jsonb_build_object('faixa', f.faixa, 'n', (select count(*) from trat t where t.perda_pct >= f.lo and t.perda_pct < f.hi)) order by f.ord)
               from (values (1, 'Ganho', -1000, 0), (2, '0 a 5%', 0, 5), (3, '5 a 10%', 5, 10), (4, '10 a 15%', 10, 15), (5, '15% ou mais', 15, 1000)) f(ord, faixa, lo, hi)),
    'curva', (select coalesce(jsonb_agg(jsonb_build_object('semana', semana, 'perda_media_pct', perda_media_pct, 'n', n) order by semana), '[]') from curva where semana between 0 and 72),
    'eventos_30d', (select coalesce(jsonb_agg(jsonb_build_object('codigo', codigo, 'n', n) order by n desc), '[]') from (
                     select e.codigo, count(*) n from clinica.eventos_adversos e join pac on pac.id = e.paciente_id
                     where e.created_at > now() - interval '30 days' group by 1) x),
    'eventos_graves_30d', (select count(*) from clinica.eventos_adversos e join pac on pac.id = e.paciente_id
                           where e.created_at > now() - interval '30 days' and e.gravidade::text in ('grave','sinal_alerta')),
    'adesao_4s_pct', (select round(100.0 * avg(least(c.n, 4)) / 4, 0) from (
                       select k.id, (select count(*) from clinica.doses d where d.paciente_id = k.id and d.dose_mg > 0 and d.aplicada_em > now() - interval '27 days') n
                       from k where etapa in ('em_tratamento','manutencao')) c),
    'humor_medio', (select round(avg(humor)::numeric, 1) from k where humor is not null),
    'por_farmaco', (select coalesce(jsonb_agg(jsonb_build_object('farmaco', farmaco, 'n', n, 'perda_media_pct', p) order by n desc), '[]') from (
                     select coalesce(farmaco, 'sem receita') farmaco, count(*) n, round(avg(perda_pct)::numeric, 1) p from trat group by 1) x)
  ),
  'operacao', jsonb_build_object(
    'pacientes_total', (select count(*) from k),
    'por_fase', (select jsonb_agg(jsonb_build_object('fase', fase, 'n', n) order by fase) from (select fase, count(*) n from k group by 1) x),
    'por_engajamento', (select jsonb_agg(jsonb_build_object('engajamento', engajamento, 'n', n) order by engajamento) from (select engajamento, count(*) n from k group by 1) x),
    'por_canal', (select jsonb_agg(jsonb_build_object('canal', coalesce(canal_nome, canal), 'n', n)) from (select canal, canal_nome, count(*) n from k group by 1, 2) x),
    'novos_por_semana', (select coalesce(jsonb_agg(jsonb_build_object('semana', to_char(s, 'DD/MM'), 'n', (select count(*) from k where k.created_at >= s and k.created_at < s + interval '7 days')) order by s), '[]')
                         from generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '1 week') s),
    'tarefas_abertas', (select count(*) from clinica.tarefas t join pac on pac.id = t.paciente_id where t.status in ('aberta','em_andamento')),
    'tarefas_sla_estourado', (select count(*) from clinica.tarefas t join pac on pac.id = t.paciente_id where t.status in ('aberta','em_andamento') and t.sla_ate < now()),
    'tarefas_30d', (select coalesce(jsonb_agg(jsonb_build_object('tipo', tipo, 'concluidas', c, 'no_prazo_pct', p, 'horas_medias', h) order by c desc), '[]') from (
                     select t.tipo, count(*) c,
                       round(100.0 * count(*) filter (where t.concluida_em <= t.sla_ate) / nullif(count(*), 0), 0) p,
                       round((avg(extract(epoch from t.concluida_em - t.created_at)) / 3600)::numeric, 1) h
                     from clinica.tarefas t join pac on pac.id = t.paciente_id
                     where t.status = 'concluida' and t.concluida_em > now() - interval '30 days' group by 1) x),
    'mensagens_30d', (select jsonb_build_object(
                        'recebidas', count(*) filter (where m.direcao = 'entrada'),
                        'enviadas_assistente', count(*) filter (where m.direcao = 'saida' and m.autor = 'sistema'),
                        'enviadas_equipe', count(*) filter (where m.direcao = 'saida' and m.autor = 'profissional'))
                      from clinica.mensagens m join clinica.conversas c on c.id = m.conversa_id join pac on pac.id = c.paciente_id
                      where m.created_at > now() - interval '30 days'),
    'checkins_28d', (select jsonb_build_object('enviados', count(*), 'respondidos', count(*) filter (where s.status = 'respondido'))
                     from clinica.seguimentos s join pac on pac.id = s.paciente_id
                     where s.tipo = 'checkin_semanal' and s.status in ('enviado','respondido','sem_resposta') and s.enviado_em > now() - interval '28 days'),
    'receitas_30d', (select count(*) from clinica.receitas r join pac on pac.id = r.paciente_id where r.status = 'assinada' and coalesce(r.emitida_em, r.assinada_em) > now() - interval '30 days'),
    'receitas_vencendo_10d', (select count(*) from k where receita_vence_em between now() and now() + interval '10 days'),
    -- Res. CFM 2.314/2022: presencial a cada ≤ 180 dias no acompanhamento crônico (modo da política: híbrido = só quem exige).
    'presencial', (select jsonb_build_object(
        'exigem', count(*),
        'entre_150_180', count(*) filter (where d >= 150 and d < 180),
        'acima_180', count(*) filter (where d >= 180))
      from (select k.id, extract(day from now() - coalesce(k.ultima_presencial_em, k.inicio_trat::timestamptz)) d
            from k where k.exige_presencial_periodica and k.etapa in ('em_tratamento','manutencao','pausado')) x),
    'faixa_flexibilizada', (select count(*) from k where faixa_flexibilizada),
    'motor', (select jsonb_build_object('decididos', count(*), 'aceitos', count(*) filter (where conduta_final = conduta_sugerida),
                       'divergentes', count(*) filter (where conduta_final <> conduta_sugerida))
              from clinica.pareceres pr join pac on pac.id = pr.paciente_id where pr.decidido_em > now() - interval '30 days'),
    'por_profissional_30d', (select coalesce(jsonb_agg(jsonb_build_object('nome', nome, 'profissao', profissao, 'atendimentos', a, 'pareceres', pa, 'receitas', rx, 'mensagens', msg) order by a desc), '[]') from (
                     select e.nome, e.profissao,
                       (select count(*) from clinica.atendimentos atd join pac on pac.id = atd.paciente_id where atd.profissional_id = e.id and atd.assinado_em > now() - interval '30 days') a,
                       (select count(*) from clinica.pareceres pr join pac on pac.id = pr.paciente_id where pr.decidido_por = e.id and pr.decidido_em > now() - interval '30 days') pa,
                       (select count(*) from clinica.receitas r join pac on pac.id = r.paciente_id where r.profissional_id = e.id and coalesce(r.emitida_em, r.assinada_em) > now() - interval '30 days') rx,
                       (select count(*) from clinica.mensagens m join clinica.conversas c on c.id = m.conversa_id join pac on pac.id = c.paciente_id where m.profissional_id = e.id and m.created_at > now() - interval '30 days') msg
                     from clinica.v_equipe e where e.ativo) x)
  )
)
$$;
revoke all on function clinica.indicadores(text, text) from public, anon, authenticated;
grant execute on function clinica.indicadores(text, text) to service_role;
