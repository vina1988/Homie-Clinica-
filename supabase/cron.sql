-- Agendamento do agendador (executar uma vez, depois de publicar as funções e definir CRON_SECRET).
-- Substitua <REF> e <CRON_SECRET>. Requer as extensões pg_cron e pg_net (Dashboard → Database → Extensions).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('bolt-agendador-15min', '*/15 * * * *', $$
  select net.http_post(
    url := 'https://<REF>.supabase.co/functions/v1/agendador',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','<CRON_SECRET>'),
    body := '{}'::jsonb
  );
$$);
