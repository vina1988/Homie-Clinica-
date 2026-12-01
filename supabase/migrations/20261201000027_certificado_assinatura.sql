-- Assinatura digital ICP-Brasil dos atendimentos (Res. CFM 2.299/2021 art. 4º; Res. CFM 2.314/2022 art. 3º; MP 2.200-2/2001).
-- Fase 1 (decisão do DT, 01/12/2026): certificado A1 do próprio médico guardado cifrado no Supabase Vault;
-- a senha é digitada a cada assinatura e nunca é guardada. Fase 2: certificado em nuvem (BirdID, VIDaaS etc.) por médico.

create table if not exists clinica.certificados (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references clinica.profissionais(id) on delete cascade,
  vault_secret_id uuid not null,           -- arquivo .pfx (base64) cifrado no Vault
  tipo text not null default 'A1' check (tipo in ('A1','nuvem')),
  titular text not null,
  cpf_mascarado text,
  emissor text,
  serial text,
  icp_brasil boolean not null default false,
  valido_de timestamptz,
  valido_ate timestamptz,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  removido_em timestamptz
);
create unique index if not exists certificado_ativo_unico on clinica.certificados (profissional_id) where ativo;
alter table clinica.certificados enable row level security;  -- só o servidor (service_role) acessa
grant select, insert, update on clinica.certificados to service_role;

-- Cofre: grava, lê e apaga o arquivo do certificado. Somente service_role executa.
create or replace function clinica.cert_guardar(p_pfx_b64 text, p_nome text) returns uuid
language sql security definer set search_path = '' as $$
  select vault.create_secret(p_pfx_b64, p_nome, 'Certificado A1 de profissional (Homie)');
$$;
create or replace function clinica.cert_ler(p_secret uuid) returns text
language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where id = p_secret;
$$;
create or replace function clinica.cert_apagar(p_secret uuid) returns void
language sql security definer set search_path = '' as $$
  delete from vault.secrets where id = p_secret;
$$;
revoke all on function clinica.cert_guardar(text, text), clinica.cert_ler(uuid), clinica.cert_apagar(uuid) from public, anon, authenticated;
grant execute on function clinica.cert_guardar(text, text), clinica.cert_ler(uuid), clinica.cert_apagar(uuid) to service_role;

-- Atendimento: PDF assinado e dados da assinatura
alter table clinica.atendimentos add column if not exists pdf_caminho text;
alter table clinica.atendimentos add column if not exists pdf_sha256 text;
alter table clinica.atendimentos add column if not exists assinatura jsonb;  -- {tipo: icp|simples, titular, serial, emissor, assinado_em}

drop trigger if exists aud_certificados on clinica.certificados;
create trigger aud_certificados after insert or update or delete on clinica.certificados for each row execute function clinica.tg_auditoria();
