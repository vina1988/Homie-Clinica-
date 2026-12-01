-- Agendador a cada 15 minutos (pg_cron + pg_net). O token é gerado aqui e lido pela função no banco: ninguém precisa copiá-lo.
create extension if not exists pg_cron;
create table if not exists clinica.agendador_config (id int primary key default 1 check (id = 1), token text not null);
alter table clinica.agendador_config enable row level security; -- sem políticas: só service_role
grant select on clinica.agendador_config to service_role;
insert into clinica.agendador_config (id, token) values (1, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) on conflict (id) do nothing;

select cron.unschedule(jobid) from cron.job where jobname = 'homie-agendador';
select cron.schedule('homie-agendador', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://bxtyexmhaitxpvhkloeh.supabase.co/functions/v1/agendador',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select token from clinica.agendador_config where id = 1)),
    body := '{}'::jsonb, timeout_milliseconds := 55000);
$$);
