-- Registro de e-mails transacionais (lembretes de consulta). Sem conteúdo clínico.
create table if not exists clinica.emails_enviados (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid references clinica.pacientes(id) on delete cascade,
  para text not null,
  assunto text not null,
  tipo text not null,
  ref_id uuid,
  status text not null check (status in ('enviado','simulado','erro')),
  provedor_id text,
  erro text,
  created_at timestamptz not null default now()
);
create index if not exists emails_paciente_idx on clinica.emails_enviados (paciente_id, created_at desc);
alter table clinica.emails_enviados enable row level security;
grant select, insert, update on clinica.emails_enviados to service_role;
