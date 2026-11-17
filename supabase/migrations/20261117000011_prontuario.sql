-- v0.7: prontuário — arquivos (exames, fotos), histórico de saúde estruturado, exames com conferência, foto da balança,
-- consentimento para fotos de progresso e guarda sem exclusão física (Lei 13.787/2018, art. 6º: mínimo de 20 anos;
-- LGPD art. 16, I: conservação para cumprimento de obrigação legal).

-- ---------- Armazenamento privado (sem acesso público; o console usa links assinados de curta duração) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('prontuario', 'prontuario', false, 20971520, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;

create table if not exists clinica.arquivos (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  tipo text not null check (tipo in ('exame','foto_progresso','foto_balanca','documento')),
  caminho text not null unique,
  mime text not null,
  bytes bigint not null default 0,
  sha256 text,
  origem text not null default 'whatsapp' check (origem in ('whatsapp','console','site')),
  wa_media_id text,
  legenda text,
  metadados jsonb not null default '{}'::jsonb,   -- ex.: {"angulo": "frente"} ou {"verificacao": {...}}
  enviado_por uuid references clinica.profissionais(id),
  excluido_em timestamptz,                          -- exclusão lógica (o arquivo continua guardado)
  created_at timestamptz not null default now()
);
create index if not exists arquivos_pac on clinica.arquivos (paciente_id, tipo, created_at desc);

-- ---------- Histórico de saúde estruturado ----------
create table if not exists clinica.historico (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  tipo text not null check (tipo in ('problema','medicamento','alergia','cirurgia','antecedente_familiar','habito','gineco')),
  descricao text not null,
  codigo text,                                      -- CID-10 quando aplicável
  detalhes jsonb not null default '{}'::jsonb,
  status text not null default 'ativo' check (status in ('ativo','resolvido','suspenso','refutado')),
  fonte text not null default 'medico' check (fonte in ('triagem','medico','paciente','exame')),
  registrado_por uuid references clinica.profissionais(id),
  inicio date,
  created_at timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists historico_pac on clinica.historico (paciente_id, tipo);

-- ---------- Exames: origem, conferência e alertas ----------
alter table clinica.exames
  add column if not exists codigo text,
  add column if not exists referencia text,
  add column if not exists arquivo_id uuid references clinica.arquivos(id),
  add column if not exists origem text not null default 'manual' check (origem in ('manual','ia','integracao')),
  add column if not exists status text not null default 'confirmado' check (status in ('pendente_revisao','confirmado','descartado')),
  add column if not exists fora_faixa boolean not null default false,
  add column if not exists alerta text,
  add column if not exists revisado_por uuid references clinica.profissionais(id),
  add column if not exists revisado_em timestamptz;

-- ---------- Peso verificado pela foto da balança ----------
alter table clinica.medidas add column if not exists verificacao jsonb;
alter table clinica.medidas drop constraint if exists medidas_fonte_check;
alter table clinica.medidas add constraint medidas_fonte_check check (fonte in ('autoinformado','dispositivo','consulta','foto_verificada'));

-- ---------- Consentimento específico para fotos de progresso ----------
alter type clinica.tipo_consentimento add value if not exists 'fotos_progresso';

-- ---------- Guarda do prontuário: nada clínico é apagado ----------
-- Exceção única: números de teste (55000…), usados no protótipo e na demonstração.
create or replace function clinica.proteger_exclusao_paciente() returns trigger language plpgsql set search_path = clinica, public as $$
begin
  if old.wa_id like '55000%' then
    perform set_config('clinica.exclusao_teste', 'on', true);   -- libera a cascata só nesta transação
    return old;
  end if;
  raise exception 'Prontuário não pode ser excluído (Lei 13.787/2018: guarda mínima de 20 anos). Para pedido do titular, use clinica.bloquear_tratamento(paciente, motivo).';
end $$;
drop trigger if exists proteger_exclusao on clinica.pacientes;
create trigger proteger_exclusao before delete on clinica.pacientes for each row execute function clinica.proteger_exclusao_paciente();

create or replace function clinica.proteger_exclusao_clinica() returns trigger language plpgsql set search_path = clinica, public as $$
begin
  if coalesce(current_setting('clinica.exclusao_teste', true), '') = 'on' then return old; end if;
  raise exception 'Registro clínico não pode ser excluído (%): faça uma retificação ou exclusão lógica.', tg_table_name;
end $$;
do $$ declare t text; begin
  foreach t in array array['atendimentos','receitas','exames','arquivos','historico','avaliacoes','eventos_adversos','pareceres','medidas','consentimentos','respostas_questionario'] loop
    execute format('drop trigger if exists proteger_exclusao on clinica.%I', t);
    execute format('create trigger proteger_exclusao before delete on clinica.%I for each row execute function clinica.proteger_exclusao_clinica()', t);
  end loop;
end $$;

-- Pedido do titular (LGPD art. 18): o prontuário é conservado por obrigação legal (art. 16, I); o resto do tratamento para.
create or replace function clinica.bloquear_tratamento(pid uuid, motivo text) returns void
language plpgsql security definer set search_path = clinica, public as $$
begin
  update clinica.pacientes set etapa = 'encerrado' where id = pid;
  update clinica.seguimentos set status = 'cancelado' where paciente_id = pid and status = 'agendado';
  update clinica.conversas set modo = 'humano', estado = 'bloqueado', contexto = jsonb_build_object('bloqueio', motivo) where paciente_id = pid;
  insert into clinica.consentimentos (paciente_id, tipo, versao_termo, aceito, canal, evidencia)
    values (pid, 'comunicacao_whatsapp', 'revogacao', false, 'console', jsonb_build_object('motivo', motivo));
  insert into clinica.auditoria (acao, tabela, registro_id, dados) values ('BLOQUEIO_TITULAR', 'pacientes', pid, jsonb_build_object('motivo', motivo));
end $$;
revoke all on function clinica.bloquear_tratamento(uuid, text) from public, anon, authenticated;
grant execute on function clinica.bloquear_tratamento(uuid, text) to service_role;

-- ---------- RLS ----------
alter table clinica.arquivos enable row level security;
alter table clinica.historico enable row level security;
create policy arq_le on clinica.arquivos for select to authenticated using (clinica.e_clinico());
create policy hist_le on clinica.historico for select to authenticated using (clinica.e_clinico());
create policy hist_medico on clinica.historico for all to authenticated using (clinica.e_medico()) with check (clinica.e_medico());
grant select on clinica.arquivos to authenticated;
grant select, insert, update on clinica.historico to authenticated;
grant all on clinica.arquivos, clinica.historico to service_role;
