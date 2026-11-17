-- Pacientes de demonstração para o Kanban (somente números de teste 55000…). Reexecutável.
create or replace function clinica.semear_demo() returns int
language plpgsql security definer set search_path = clinica, public, extensions as $$
declare
  med uuid; p uuid; cv uuid; at uuid; n int := 0;
  r record;
begin
  delete from clinica.pacientes where wa_id like '5500099%';
  select id into med from clinica.profissionais where nome = 'Médico Protótipo (simulação)';
  if med is null then
    insert into clinica.profissionais (nome, papel, conselho, registro, uf) values ('Médico Protótipo (simulação)', 'medico', 'CRM', '000000', 'SP') returning id into med;
  end if;

  for r in select * from (values
    -- nome, etapa, semanas, peso_ini, peso_atual, dias_sem_resposta, checkins_perdidos, humor, imc, rota, farmaco, cenario
    ('Bruna Demo',    'triagem',           null::int, 92.0, 92.0,  2, 0, null::int, null::numeric, null::text, null::text, null::text),
    ('Carlos Demo',   'aguardando_medico', null, 104.0, 104.0, 0, 0, null, 33.9, 'revisao_assincrona', null, 'dm2'),
    ('Daniela Demo',  'consulta_agendada', null, 88.0, 88.0,   1, 0, null, 31.2, 'consulta_sincrona', null, 'sem_comorbidade_relevante'),
    ('Eduardo Demo',  'em_tratamento',     2,   110.0, 108.1,  0, 0, 8,    35.1, 'revisao_assincrona', 'tirzepatida', 'aos'),
    ('Fernanda Demo', 'em_tratamento',     9,    95.0, 90.2,  16, 2, 6,    34.0, 'revisao_assincrona', 'semaglutida_2_4', 'pre_diabetes'),
    ('Gustavo Demo',  'em_tratamento',     20,  120.0, 116.4,  1, 0, 7,    38.7, 'revisao_assincrona', 'semaglutida_2_4', 'dcv'),
    ('Helena Demo',   'em_tratamento',     24,   98.0, 86.0,   2, 0, 9,    36.0, 'revisao_assincrona', 'tirzepatida', 'pre_diabetes'),
    ('Igor Demo',     'manutencao',        40,  112.0, 94.0,  35, 3, null, 37.0, 'revisao_assincrona', 'tirzepatida', 'dm2'),
    ('Juliana Demo',  'em_tratamento',     6,    90.0, 87.3,   3, 0, 3,    32.5, 'revisao_assincrona', 'tirzepatida', 'sem_comorbidade_relevante'),
    ('Karla Demo',    'nao_elegivel',      null, 72.0, 72.0,   4, 0, null, 26.4, 'nao_elegivel', null, 'sem_comorbidade_relevante')
  ) as t(nome, etapa, semanas, peso_ini, peso_atual, dias, perdidos, humor, imc, rota, farmaco, cenario)
  loop
    n := n + 1;
    insert into clinica.pacientes (wa_id, nome, etapa, sexo, medico_responsavel, data_inicio_tratamento, created_at)
    values ('5500099' || lpad(n::text, 6, '0'), r.nome, r.etapa::clinica.etapa, 'F', case when r.farmaco is not null then med end,
            case when r.semanas is not null then (now() - make_interval(weeks => r.semanas))::date end,
            now() - make_interval(days => coalesce(r.semanas * 7, 0) + r.dias + 3))
    returning id into p;
    insert into clinica.consentimentos (paciente_id, tipo, versao_termo, aceito, canal)
      select p, x::clinica.tipo_consentimento, 'demo', true, 'site' from unnest(array['lgpd_dados_saude','telessaude','uso_ia','comunicacao_whatsapp']) x;
    insert into clinica.conversas (paciente_id, estado, modo, ultima_entrada_em)
      values (p, case r.etapa when 'triagem' then 'questionario' when 'aguardando_medico' then 'aguardando_medico' else 'acompanhamento' end, 'ia', now() - make_interval(days => r.dias))
      returning id into cv;
    insert into clinica.mensagens (conversa_id, direcao, autor, conteudo, created_at)
      values (cv, 'entrada', 'paciente', case when r.dias > 14 then 'ok' else 'Feito o check-in!' end, now() - make_interval(days => r.dias));
    insert into clinica.medidas (paciente_id, tipo, valor, unidade, medido_em)
      values (p, 'peso', r.peso_ini, 'kg', now() - make_interval(days => coalesce(r.semanas * 7, 0) + r.dias + 3));
    if r.peso_atual <> r.peso_ini then
      insert into clinica.medidas (paciente_id, tipo, valor, unidade, medido_em) values (p, 'peso', r.peso_atual, 'kg', now() - make_interval(days => r.dias));
    end if;
    if r.humor is not null then insert into clinica.medidas (paciente_id, tipo, valor, medido_em) values (p, 'humor', r.humor, now() - make_interval(days => r.dias)); end if;
    if r.imc is not null then
      insert into clinica.avaliacoes (paciente_id, tipo, versao_protocolo, imc, rota, prioridade, nos, cenarios, revisada_por, revisada_em, decisao_medica)
      values (p, 'inicial', 'bolt-br-v0.1-2026-11', r.imc, r.rota::clinica.rota, 'normal', '{}'::jsonb, array[r.cenario],
              case when r.farmaco is not null or r.etapa = 'nao_elegivel' then med end,
              case when r.farmaco is not null or r.etapa = 'nao_elegivel' then now() - make_interval(weeks => coalesce(r.semanas, 0)) end,
              case when r.farmaco is not null or r.etapa = 'nao_elegivel' then 'concorda' end);
    end if;
    if r.etapa = 'aguardando_medico' then
      insert into clinica.tarefas (paciente_id, tipo, prioridade, sla_ate, descricao) values (p, 'revisao_assincrona', 'alta', now() + interval '6 hours', 'Avaliação inicial: rota revisao_assincrona');
    end if;
    if r.etapa = 'consulta_agendada' then
      insert into clinica.tarefas (paciente_id, tipo, prioridade, sla_ate, descricao) values (p, 'teleconsulta', 'alta', now() + interval '20 hours', 'Pancreatite prévia: consulta por vídeo antes de prescrever');
    end if;
    if r.farmaco is not null then
      insert into clinica.atendimentos (paciente_id, profissional_id, modalidade, conduta, assinado_em, created_at)
        values (p, med, 'assincrona', 'Início do tratamento', now() - make_interval(weeks => r.semanas), now() - make_interval(weeks => r.semanas)) returning id into at;
      insert into clinica.receitas (paciente_id, atendimento_id, profissional_id, farmaco, esquema, status, assinada_em, plataforma_externa)
        values (p, at, med, r.farmaco, '{}'::jsonb, 'assinada', now() - make_interval(days => least(r.semanas * 7, 82)), 'demo');
      insert into clinica.planos_cuidado (paciente_id, dominio, acoes) select p, d::clinica.dominio, '["plano demo"]'::jsonb from unnest(array['nutricional','fisico','mental']) d;
      -- check-ins: respondidos nas últimas semanas, exceto os perdidos
      for i in 1..least(coalesce(r.semanas, 0), 4) loop
        insert into clinica.seguimentos (paciente_id, tipo, agendado_para, status, enviado_em, respondido_em, questionario_id)
        values (p, 'checkin_semanal', now() - make_interval(days => i * 7), case when i <= r.perdidos then 'sem_resposta' else 'respondido' end,
                now() - make_interval(days => i * 7), case when i > r.perdidos then now() - make_interval(days => i * 7 - 1) end, 'seguimento_semanal');
      end loop;
      insert into clinica.seguimentos (paciente_id, tipo, agendado_para, questionario_id) values (p, 'checkin_semanal', now() + interval '3 days', 'seguimento_semanal');
      insert into clinica.engajamento (paciente_id, evento, pontos) values (p, 'checkin_respondido', 10 * greatest(least(coalesce(r.semanas, 0), 4) - r.perdidos, 0));
    end if;
  end loop;
  -- um evento adverso leve para dar cor
  insert into clinica.eventos_adversos (paciente_id, codigo, gravidade, conduta)
    select id, 'nausea_leve', 'leve', 'Medidas dietéticas' from clinica.pacientes where nome = 'Eduardo Demo';
  return n;
end $$;
revoke all on function clinica.semear_demo() from public, anon, authenticated;
select clinica.semear_demo();
grant execute on function clinica.semear_demo() to service_role;
