-- Exames: nível em cores (normal, limítrofe, alterado, crítico), faixa do próprio laudo e texto não numérico.
alter table clinica.exames
  add column if not exists nivel text check (nivel in ('normal','limitrofe','alterado','critico','sem_referencia')),
  add column if not exists ref_min numeric,
  add column if not exists ref_max numeric,
  add column if not exists valor_texto text,
  add column if not exists sinal_laudo text;

-- Interpretação por IA do conjunto de exames para a jornada de emagrecimento.
-- É apoio ao médico (Res. CFM 2.454/2026): fica pendente até um médico validar ou recusar; nunca vai ao paciente.
create table if not exists clinica.exames_interpretacoes (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  modelo text,
  exames_ids uuid[] not null default '{}',
  contexto jsonb,
  proposta jsonb not null,
  status text not null default 'pendente' check (status in ('pendente','validada','recusada')),
  nota_medico text,
  solicitado_por uuid references clinica.profissionais(id),
  validado_por uuid references clinica.profissionais(id),
  validado_em timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists exames_interpretacoes_pac on clinica.exames_interpretacoes (paciente_id, created_at desc);
alter table clinica.exames_interpretacoes enable row level security;
