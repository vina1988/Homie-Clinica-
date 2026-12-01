-- Alerta de acesso em dispositivo novo (segurança do console). Guarda só o identificador aleatório do navegador, o navegador e o IP.
create table if not exists clinica.dispositivos_profissional (
  id uuid primary key default gen_random_uuid(),
  profissional_id uuid not null references clinica.profissionais(id) on delete cascade,
  dispositivo text not null,
  navegador text,
  ip text,
  primeiro_acesso timestamptz not null default now(),
  ultimo_acesso timestamptz not null default now(),
  unique (profissional_id, dispositivo)
);
alter table clinica.dispositivos_profissional enable row level security;
grant select, insert, update on clinica.dispositivos_profissional to service_role;
-- Restos do protótipo (desligado em 01/12/2026): a senha compartilhada deixa de existir no banco
update clinica.prototipo_config set token = encode(extensions.gen_random_bytes(32), 'hex') where id = 1;  -- senha antiga invalidada
