-- Cobertura de entrega: sem linha ativa = entrega em todo o Brasil. Com linhas, vale estado inteiro (só UF) ou faixa de CEP.
create table if not exists clinica.cobertura_entrega (
  id uuid primary key default gen_random_uuid(),
  uf char(2) not null check (uf ~ '^[A-Z]{2}$'),
  cep_inicio char(8) check (cep_inicio ~ '^\d{8}$'),
  cep_fim char(8) check (cep_fim ~ '^\d{8}$'),
  observacao text,
  ativo boolean not null default true,
  criado_por uuid references clinica.profissionais(id),
  created_at timestamptz not null default now(),
  check ((cep_inicio is null) = (cep_fim is null) and (cep_inicio is null or cep_inicio <= cep_fim))
);
alter table clinica.cobertura_entrega enable row level security;
drop policy if exists cob_le on clinica.cobertura_entrega;
create policy cob_le on clinica.cobertura_entrega for select to authenticated using (clinica.e_clinico());

-- Paciente fora da área: segue atendido (receita para farmácia local) e entra na lista de aviso
alter table clinica.pacientes add column if not exists fora_cobertura boolean not null default false;
alter table clinica.pacientes add column if not exists aviso_entrega_desde timestamptz;
alter table clinica.pacientes add column if not exists aviso_entrega_enviado_em timestamptz;
