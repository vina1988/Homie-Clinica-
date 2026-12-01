-- Régua personalizada por paciente: ligar/desligar regras, ajustar parâmetros e texto, limites próprios e contatos avulsos.
create table if not exists clinica.regua_paciente (
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  regra_id text not null references clinica.regua_regras(id),
  ativo boolean,                 -- null = segue o padrão; false = desligada para este paciente
  parametros jsonb,              -- sobrepõe os parâmetros da regra (ex.: {"dias": 21})
  mensagem text,                 -- texto próprio para este paciente
  justificativa text not null check (length(justificativa) >= 5),
  definido_por uuid references clinica.profissionais(id),
  definido_em timestamptz not null default now(),
  primary key (paciente_id, regra_id)
);
create table if not exists clinica.regua_personalizados (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  mensagem text not null check (length(mensagem) between 5 and 1000),
  proximo_envio timestamptz not null,
  recorrencia_dias int check (recorrencia_dias between 1 and 90),
  fim_em timestamptz,
  ativo boolean not null default true,
  criado_por uuid references clinica.profissionais(id),
  criado_em timestamptz not null default now()
);
alter table clinica.pacientes add column if not exists regua_max_dia int check (regua_max_dia between 0 and 5);
alter table clinica.pacientes add column if not exists regua_max_semana int check (regua_max_semana between 0 and 21);
alter table clinica.regua_envios add column if not exists texto text;
alter table clinica.regua_envios add column if not exists personalizado_id uuid references clinica.regua_personalizados(id) on delete set null;

insert into clinica.regua_regras (id, ordem, nome, descricao, gatilho, parametros, mensagem, botoes, prioridade, essencial, validade_horas, status, aprovado_em)
values ('personalizado', 200, 'Contato personalizado', 'Mensagem escrita pela equipe para um paciente, com data e recorrência', 'personalizado', '{}', '(texto definido por paciente)', '[]', 'operacional', false, 24, 'aprovada', now())
on conflict (id) do nothing;

alter table clinica.regua_paciente enable row level security;
alter table clinica.regua_personalizados enable row level security;
create policy rp_le on clinica.regua_paciente for select to authenticated using (clinica.pode('seguimento','ver'));
create policy rpe_le on clinica.regua_personalizados for select to authenticated using (clinica.pode('seguimento','ver'));
grant select, insert, update, delete on clinica.regua_paciente, clinica.regua_personalizados to service_role;
grant select on clinica.regua_paciente, clinica.regua_personalizados to authenticated;
