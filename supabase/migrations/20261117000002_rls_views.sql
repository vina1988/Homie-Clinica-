-- RLS: pacientes não têm login (canal é o WhatsApp, via service role nas Edge Functions).
-- Profissionais autenticados acessam conforme papel. Princípio do mínimo necessário (LGPD art. 6º, III).

create or replace function clinica.meu_papel() returns clinica.papel
language sql stable security definer set search_path = clinica, public as $$
  select papel from clinica.profissionais where auth_user_id = auth.uid() and ativo
$$;
create or replace function clinica.meu_id() returns uuid
language sql stable security definer set search_path = clinica, public as $$
  select id from clinica.profissionais where auth_user_id = auth.uid() and ativo
$$;
create or replace function clinica.e_clinico() returns boolean
language sql stable set search_path = '' as $$ select coalesce(clinica.meu_papel() <> 'suporte', false) $$;
create or replace function clinica.e_medico() returns boolean
language sql stable set search_path = '' as $$ select coalesce(clinica.meu_papel() in ('medico','diretor_tecnico'), false) $$;

do $$
declare t text;
begin
  foreach t in array array['profissionais','pacientes','consentimentos','conversas','mensagens','questionarios','respostas_questionario',
    'avaliacoes','tarefas','atendimentos','receitas','medidas','exames','doses','eventos_adversos','planos_cuidado','seguimentos',
    'engajamento','interacoes_ia','referencias_protocolo','auditoria']
  loop
    execute format('alter table clinica.%I enable row level security', t);
  end loop;
end $$;

-- Leitura clínica ampla (equipe multidisciplinar), escrita por papel
create policy prof_le on clinica.profissionais for select to authenticated using (clinica.meu_papel() is not null);
create policy ref_le on clinica.referencias_protocolo for select to authenticated using (clinica.meu_papel() is not null);
create policy q_le on clinica.questionarios for select to authenticated using (clinica.meu_papel() is not null);

create policy pac_le on clinica.pacientes for select to authenticated using (clinica.meu_papel() is not null);
create policy pac_atualiza on clinica.pacientes for update to authenticated using (clinica.e_clinico()) with check (clinica.e_clinico());

create policy cons_le on clinica.consentimentos for select to authenticated using (clinica.e_clinico());
create policy conv_le on clinica.conversas for select to authenticated using (clinica.meu_papel() is not null);
create policy conv_assume on clinica.conversas for update to authenticated using (clinica.meu_papel() is not null) with check (clinica.meu_papel() is not null);
create policy msg_le on clinica.mensagens for select to authenticated using (clinica.meu_papel() is not null);

create policy resp_le on clinica.respostas_questionario for select to authenticated using (clinica.e_clinico());
create policy aval_le on clinica.avaliacoes for select to authenticated using (clinica.e_clinico());
create policy aval_revisa on clinica.avaliacoes for update to authenticated using (clinica.e_medico()) with check (clinica.e_medico());

create policy tar_le on clinica.tarefas for select to authenticated using (clinica.meu_papel() is not null);
create policy tar_atualiza on clinica.tarefas for update to authenticated using (clinica.meu_papel() is not null) with check (clinica.meu_papel() is not null);
create policy tar_cria on clinica.tarefas for insert to authenticated with check (clinica.e_clinico());

create policy at_le on clinica.atendimentos for select to authenticated using (clinica.e_clinico());
create policy at_cria on clinica.atendimentos for insert to authenticated with check (clinica.e_clinico() and profissional_id = clinica.meu_id());
create policy at_edita on clinica.atendimentos for update to authenticated using (profissional_id = clinica.meu_id()) with check (profissional_id = clinica.meu_id());

create policy rx_le on clinica.receitas for select to authenticated using (clinica.e_clinico());
create policy rx_cria on clinica.receitas for insert to authenticated with check (clinica.e_medico() and profissional_id = clinica.meu_id());
create policy rx_edita on clinica.receitas for update to authenticated using (clinica.e_medico() and profissional_id = clinica.meu_id()) with check (profissional_id = clinica.meu_id());

create policy med_le on clinica.medidas for select to authenticated using (clinica.e_clinico());
create policy med_cria on clinica.medidas for insert to authenticated with check (clinica.e_clinico());
create policy ex_le on clinica.exames for select to authenticated using (clinica.e_clinico());
create policy ex_cria on clinica.exames for insert to authenticated with check (clinica.e_clinico());
create policy dose_le on clinica.doses for select to authenticated using (clinica.e_clinico());
create policy ea_le on clinica.eventos_adversos for select to authenticated using (clinica.e_clinico());
create policy ea_edita on clinica.eventos_adversos for update to authenticated using (clinica.e_medico()) with check (clinica.e_medico());
create policy pc_le on clinica.planos_cuidado for select to authenticated using (clinica.e_clinico());
create policy pc_escreve on clinica.planos_cuidado for all to authenticated using (clinica.e_clinico()) with check (clinica.e_clinico());
create policy seg_le on clinica.seguimentos for select to authenticated using (clinica.meu_papel() is not null);
create policy eng_le on clinica.engajamento for select to authenticated using (clinica.meu_papel() is not null);
create policy ia_le on clinica.interacoes_ia for select to authenticated using (clinica.e_clinico());
create policy aud_le on clinica.auditoria for select to authenticated using (clinica.meu_papel() = 'diretor_tecnico');

grant usage on schema clinica to authenticated, service_role;
grant select, insert, update on all tables in schema clinica to authenticated;
revoke all on schema clinica from anon;
grant all on all tables in schema clinica to service_role;
grant usage, select on all sequences in schema clinica to service_role;

-- ---------- Visões de gestão clínica ----------
create view clinica.v_fila_clinica with (security_invoker = true) as
select t.id, t.tipo, t.dominio, t.prioridade, t.status, t.sla_ate,
       (t.sla_ate < now() and t.status in ('aberta','em_andamento')) as sla_estourado,
       p.id as paciente_id, p.nome, p.etapa, a.imc, a.rota, a.flags, a.sugestao_para_medico, t.descricao, t.created_at
from clinica.tarefas t
join clinica.pacientes p on p.id = t.paciente_id
left join clinica.avaliacoes a on a.id = t.avaliacao_id
where t.status in ('aberta','em_andamento')
order by case t.prioridade when 'urgente' then 0 when 'alta' then 1 when 'normal' then 2 else 3 end, t.sla_ate nulls last;

-- Conformidade por paciente em tratamento (OMS C2, C3, C7; Lei 14.510/2022; LGPD art. 11)
create view clinica.v_conformidade with (security_invoker = true) as
select p.id as paciente_id, p.nome, p.etapa, p.data_inicio_tratamento,
  exists (select 1 from clinica.consentimentos c where c.paciente_id = p.id and c.tipo = 'lgpd_dados_saude' and c.aceito) as ok_lgpd,
  exists (select 1 from clinica.consentimentos c where c.paciente_id = p.id and c.tipo = 'telessaude' and c.aceito) as ok_tcle_telessaude,
  exists (select 1 from clinica.consentimentos c where c.paciente_id = p.id and c.tipo = 'uso_ia' and c.aceito) as ok_ciencia_ia,
  exists (select 1 from clinica.planos_cuidado pc where pc.paciente_id = p.id and pc.dominio = 'nutricional' and pc.status = 'ativo') as ok_oms_c3_nutricao,
  exists (select 1 from clinica.planos_cuidado pc where pc.paciente_id = p.id and pc.dominio = 'fisico' and pc.status = 'ativo') as ok_oms_c3_atividade,
  (not p.presencial_indicada or p.ultima_presencial_em is not null) as ok_presencial_quando_indicada,
  (select max(m.medido_em) from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'peso') as ultimo_peso_em,
  ((select max(m.medido_em) from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'peso') >= now() - interval '35 days') as ok_oms_c2_monitoramento
from clinica.pacientes p
where p.etapa in ('em_tratamento','manutencao','pausado');

-- Indicadores (OMS C7) e retenção
create view clinica.v_indicadores with (security_invoker = true) as
select
  (select count(*) from clinica.pacientes where etapa in ('em_tratamento','manutencao')) as pacientes_ativos,
  (select count(*) from clinica.tarefas where status in ('aberta','em_andamento')) as fila_aberta,
  (select count(*) from clinica.tarefas where status in ('aberta','em_andamento') and sla_ate < now()) as sla_estourado,
  (select count(*) from clinica.eventos_adversos where created_at > now() - interval '30 days') as eventos_30d,
  (select count(*) from clinica.eventos_adversos where notificar_vigimed and vigimed_protocolo is null) as vigimed_pendentes,
  (select round(100.0 * count(*) filter (where decisao_medica = 'discorda') / nullif(count(*) filter (where decisao_medica is not null), 0), 1) from clinica.avaliacoes) as pct_divergencia_medico_motor,
  (select count(*) from clinica.seguimentos where tipo = 'checkin_semanal' and status = 'respondido' and respondido_em > now() - interval '7 days') as checkins_respondidos_7d,
  (select count(*) from clinica.seguimentos where tipo = 'checkin_semanal' and status in ('enviado','sem_resposta') and enviado_em > now() - interval '7 days') as checkins_sem_resposta_7d;

grant select on clinica.v_fila_clinica, clinica.v_conformidade, clinica.v_indicadores to authenticated;
grant all on clinica.v_fila_clinica, clinica.v_conformidade, clinica.v_indicadores to service_role;
