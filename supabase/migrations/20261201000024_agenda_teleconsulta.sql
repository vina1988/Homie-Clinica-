-- Agenda e teleconsulta na própria plataforma.
-- Regras iniciais (decisão do DT, 01/12/2026): consulta médica de 10 a 20 min; o paciente escolhe o horário sozinho;
-- antecedência mínima de 1 dia útil; sem gravação. Res. CFM 2.314/2022: registro em prontuário a cada atendimento.

create extension if not exists btree_gist with schema extensions;

-- Configuração geral (uma linha)
create table if not exists clinica.agenda_config (
  id int primary key default 1 check (id = 1),
  antecedencia_dias_uteis int not null default 1,   -- não marca antes do próximo dia útil
  janela_dias int not null default 14,              -- até quantos dias à frente o paciente vê horários
  max_opcoes int not null default 9,                -- itens na lista do WhatsApp (limite da Meta: 10 linhas)
  link_abre_min int not null default 10,            -- sala abre X min antes
  tolerancia_falta_min int not null default 15,     -- após o início sem entrada → tarefa de verificação
  lembrete_vespera boolean not null default true,
  lembrete_1h boolean not null default true,
  lembrete_link boolean not null default true,
  lembrete_email boolean not null default true,      -- canal ativo agora
  lembrete_whatsapp boolean not null default false,  -- liga depois do pagamento na Meta (modelos aprovados)
  atualizado_em timestamptz not null default now()
);
insert into clinica.agenda_config (id) values (1) on conflict do nothing;

-- Disponibilidade semanal de cada profissional (horário de Brasília)
create table if not exists clinica.disponibilidade (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references clinica.profissionais(id) on delete cascade,
  dominio clinica.dominio not null default 'medico',
  dia_semana int not null check (dia_semana between 0 and 6),   -- 0 = domingo
  inicio time not null,
  fim time not null,
  duracao_min int not null default 20 check (duracao_min between 10 and 60),
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  check (fim > inicio)
);
create index if not exists disponibilidade_prof_idx on clinica.disponibilidade (profissional_id, dia_semana) where ativo;

-- Bloqueios pontuais (férias, compromisso)
create table if not exists clinica.bloqueios_agenda (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references clinica.profissionais(id) on delete cascade,
  inicio timestamptz not null,
  fim timestamptz not null,
  motivo text,
  created_at timestamptz not null default now(),
  check (fim > inicio)
);

-- Feriados (não contam como dia útil e não oferecem horário)
create table if not exists clinica.feriados (
  data date primary key,
  nome text not null,
  abrangencia text not null default 'nacional'
);
insert into clinica.feriados (data, nome) values
  ('2026-12-25','Natal'),
  ('2027-01-01','Confraternização Universal'),
  ('2027-02-08','Carnaval (ponto facultativo)'),
  ('2027-02-09','Carnaval (ponto facultativo)'),
  ('2027-03-26','Sexta-feira Santa'),
  ('2027-04-21','Tiradentes'),
  ('2027-05-01','Dia do Trabalho'),
  ('2027-05-27','Corpus Christi (ponto facultativo)'),
  ('2027-09-07','Independência do Brasil'),
  ('2027-10-12','Nossa Senhora Aparecida'),
  ('2027-11-02','Finados'),
  ('2027-11-15','Proclamação da República'),
  ('2027-11-20','Dia Nacional de Zumbi e da Consciência Negra'),
  ('2027-12-25','Natal')
on conflict do nothing;

-- Agendamentos
create table if not exists clinica.agendamentos (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  profissional_id uuid not null references clinica.profissionais(id),
  dominio clinica.dominio not null default 'medico',
  tarefa_id uuid references clinica.tarefas(id),
  atendimento_id uuid references clinica.atendimentos(id),
  inicio timestamptz not null,
  fim timestamptz not null,
  status text not null default 'marcado'
    check (status in ('marcado','confirmado','em_andamento','realizado','falta','cancelado')),
  origem text not null default 'paciente' check (origem in ('paciente','equipe')),
  token text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),  -- link da sala de espera do paciente
  sala_provedor text,
  sala_nome text,
  sala_url text,               -- sem token; tokens são gerados na entrada
  lembretes jsonb not null default '{}'::jsonb,   -- {vespera: ts, h1: ts, link: ts, email_*: ts}
  confirmado_em timestamptz,
  paciente_entrou_em timestamptz,
  profissional_entrou_em timestamptz,
  cancelado_em timestamptz,
  cancelado_por text,
  motivo_cancelamento text,
  created_at timestamptz not null default now(),
  check (fim > inicio),
  -- Nunca dois pacientes no mesmo horário do mesmo profissional
  constraint agendamento_sem_choque exclude using gist (
    profissional_id with =, tstzrange(inicio, fim, '[)') with &&
  ) where (status in ('marcado','confirmado','em_andamento'))
);
create index if not exists agendamentos_paciente_idx on clinica.agendamentos (paciente_id, inicio desc);
create index if not exists agendamentos_ativos_idx on clinica.agendamentos (inicio) where status in ('marcado','confirmado','em_andamento');

-- Um paciente com no máximo uma consulta futura ativa por área
create unique index if not exists agendamento_unico_ativo on clinica.agendamentos (paciente_id, dominio)
  where status in ('marcado','confirmado');

-- Convites enviados (lista de horários mandada ao paciente)
create table if not exists clinica.convites_agenda (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  dominio clinica.dominio not null default 'medico',
  tarefa_id uuid references clinica.tarefas(id),
  criado_por uuid references clinica.profissionais(id),
  status text not null default 'aberto' check (status in ('aberto','agendado','expirado','cancelado')),
  created_at timestamptz not null default now()
);

-- Atendimento: registro de horário e tecnologia (Res. CFM 2.314/2022)
alter table clinica.atendimentos add column if not exists agendamento_id uuid references clinica.agendamentos(id);
alter table clinica.atendimentos add column if not exists queixa text;
alter table clinica.atendimentos add column if not exists dados_informados jsonb not null default '{}'::jsonb; -- peso, PA, cintura informados
alter table clinica.atendimentos add column if not exists tecnologia text;

-- RLS: só clínicos leem; escrita apenas pelas funções (service_role)
alter table clinica.agenda_config enable row level security;
alter table clinica.disponibilidade enable row level security;
alter table clinica.bloqueios_agenda enable row level security;
alter table clinica.feriados enable row level security;
alter table clinica.agendamentos enable row level security;
alter table clinica.convites_agenda enable row level security;
drop policy if exists ag_le on clinica.agendamentos;
create policy ag_le on clinica.agendamentos for select to authenticated using (clinica.e_clinico());
drop policy if exists disp_le on clinica.disponibilidade;
create policy disp_le on clinica.disponibilidade for select to authenticated using (clinica.e_clinico());

grant select, insert, update, delete on clinica.agenda_config, clinica.disponibilidade, clinica.bloqueios_agenda,
  clinica.feriados, clinica.agendamentos, clinica.convites_agenda to service_role;
grant select on clinica.agendamentos, clinica.disponibilidade to authenticated;

-- Auditoria nas tabelas novas
drop trigger if exists aud_agendamentos on clinica.agendamentos;
create trigger aud_agendamentos after insert or update or delete on clinica.agendamentos for each row execute function clinica.tg_auditoria();
drop trigger if exists aud_disponibilidade on clinica.disponibilidade;
create trigger aud_disponibilidade after insert or update or delete on clinica.disponibilidade for each row execute function clinica.tg_auditoria();

-- Visão da agenda para o console
create or replace view clinica.v_agenda with (security_invoker = true) as
select a.id, a.inicio, a.fim, a.status, a.dominio, a.origem, a.atendimento_id, a.tarefa_id,
  a.confirmado_em, a.paciente_entrou_em, a.profissional_entrou_em, a.lembretes,
  a.profissional_id, pr.nome as profissional, pr.conselho, pr.registro, pr.uf as prof_uf,
  p.id as paciente_id, p.nome as paciente, p.wa_id, p.teste,
  at.assinado_em
from clinica.agendamentos a
join clinica.pacientes p on p.id = a.paciente_id
join clinica.profissionais pr on pr.id = a.profissional_id
left join clinica.atendimentos at on at.id = a.atendimento_id;
grant select on clinica.v_agenda to service_role;
