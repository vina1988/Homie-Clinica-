-- Protótipo navegável (aplicado em 17/11/2026). Token guardado no banco, acessível só pelo service_role.
create table clinica.prototipo_config (id int primary key default 1 check (id = 1), token text not null default encode(extensions.gen_random_bytes(18), 'hex'), criado_em timestamptz not null default now());
alter table clinica.prototipo_config enable row level security;
revoke all on clinica.prototipo_config from authenticated, anon;
grant all on clinica.prototipo_config to service_role;
insert into clinica.prototipo_config default values;
-- Expõe o schema clinica na API (equivalente a Settings → API → Exposed schemas)
alter role authenticator set pgrst.db_schemas = 'public, graphql_public, clinica';
notify pgrst, 'reload config';
-- Atalho de teste pelo banco (pg_net): chama a função prototipo com o token
create extension if not exists pg_net;
create or replace function clinica.proto(corpo jsonb) returns bigint language sql security definer set search_path = clinica, public as $$
  select net.http_post(url := 'https://bxtyexmhaitxpvhkloeh.supabase.co/functions/v1/prototipo',
    headers := jsonb_build_object('Content-Type','application/json','x-prototipo-token',(select token from clinica.prototipo_config)),
    body := corpo, timeout_milliseconds := 20000)
$$;
revoke all on function clinica.proto(jsonb) from public, anon, authenticated;
