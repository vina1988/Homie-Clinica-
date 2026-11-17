-- v0.9: canais de origem do paciente. A plataforma é da clínica (Homie); parceiros como a Bolt Med apenas encaminham pacientes.
--  • clinica.canais: "direto" (a própria clínica) e um registro por parceiro
--  • pacientes.canal: origem gravada na primeira entrada e não sobrescrita por encaminhamentos posteriores
--  • parceiro não acessa a plataforma; retorno ao parceiro só pelos eventos listados em retorno_permitido, com consentimento do paciente
create table if not exists clinica.canais (
  codigo text primary key check (codigo ~ '^[a-z0-9_]{2,30}$'),
  nome text not null,
  tipo text not null check (tipo in ('direto','parceiro')),
  nome_exibicao text,                       -- como o parceiro aparece para o paciente
  mostrar_nome boolean not null default false, -- só true se o contrato de parceria permitir citar o parceiro
  segredo_env text,                         -- nome da variável de ambiente com o segredo HMAC do parceiro
  retorno_permitido text[] not null default '{}' check (retorno_permitido <@ array['consulta_realizada','nao_elegivel','encerrado']::text[]),
  ativo boolean not null default true,
  observacao text,
  criado_em timestamptz not null default now()
);
create unique index if not exists canais_um_direto on clinica.canais (tipo) where tipo = 'direto';

insert into clinica.canais (codigo, nome, tipo, nome_exibicao, mostrar_nome, segredo_env, observacao) values
  ('direto', 'Homie (direto)', 'direto', null, false, null, 'Pacientes que chegam pelos canais da própria clínica.'),
  ('bolt', 'Bolt Med', 'parceiro', 'a Bolt Med', false, 'WEBHOOK_SECRET_BOLT',
   'Parceiro que encaminha pelo site. Mostrar o nome e os eventos de retorno dependem do contrato de parceria (pendente).')
on conflict (codigo) do nothing;

-- consentimento específico para devolver eventos ao parceiro (LGPD: finalidade e compartilhamento informados)
alter type clinica.tipo_consentimento add value if not exists 'compartilhamento_parceiro';

alter table clinica.pacientes
  add column if not exists canal text not null default 'direto' references clinica.canais(codigo),
  add column if not exists codigo_encaminhamento text,   -- lead_id do parceiro
  add column if not exists encaminhado_em timestamptz;
create index if not exists pacientes_canal on clinica.pacientes (canal);

alter table clinica.canais enable row level security;
-- canais não contém dado de paciente; leitura para a equipe da clínica, escrita só pelo backend/diretor técnico
create policy canais_le on clinica.canais for select to authenticated using (clinica.meu_papel() is not null);
create policy canais_dt on clinica.canais for all to authenticated using (clinica.meu_papel() = 'diretor_tecnico') with check (clinica.meu_papel() = 'diretor_tecnico');
grant select on clinica.canais to authenticated;
grant all on clinica.canais to service_role;

-- Pacientes de demonstração: metade marcada como vinda do parceiro, para testar o filtro
update clinica.pacientes set canal = 'bolt', encaminhado_em = created_at
where wa_id like '55000%' and (('x' || substr(md5(wa_id), 1, 2))::bit(8)::int % 2) = 0 and canal = 'direto';

-- Retorno ao parceiro (fila; o envio é feito por uma função à parte quando o contrato definir o formato)
create table if not exists clinica.retornos_parceiro (
  id bigint generated always as identity primary key,
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  canal text not null references clinica.canais(codigo),
  evento text not null check (evento in ('consulta_realizada','nao_elegivel','encerrado')),
  codigo_encaminhamento text,
  status text not null default 'pendente' check (status in ('pendente','enviado','bloqueado_sem_consentimento','erro')),
  criado_em timestamptz not null default now(),
  enviado_em timestamptz
);
alter table clinica.retornos_parceiro enable row level security;
create policy rp_parc_le on clinica.retornos_parceiro for select to authenticated using (clinica.meu_papel() = 'diretor_tecnico');
grant all on clinica.retornos_parceiro to service_role;
