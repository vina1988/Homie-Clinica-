-- Homie · canais, campanhas e origem de cada entrada (landing, calculadora, WhatsApp, parceiros)
-- Adaptado do kit da landing (20261201120000_canais_campanhas_origens.sql) ao schema real da plataforma.
-- Diferenças em relação ao kit:
--  * clinica.canais já existe (chave codigo; colunas observacao e criado_em): não recria a tabela nem duplica colunas.
--  * canais.tipo tem CHECK ('direto','parceiro'), usado pela intake-site (só aceita tipo 'parceiro' com segredo):
--    a lista é ampliada e os tipos do kit foram traduzidos (proprio → direto, parceiro_encaminhador → parceiro).
--    Parceiros de cuidado ficam com tipo próprio para nunca serem aceitos pela intake-site assinada.
--  * origens.paciente_id ganha chave estrangeira; funções com search_path vazio; view com security_invoker.
--  * a retenção de 12 meses dos contatos da calculadora é agendada no pg_cron (no kit estava comentada).

-- 1. Canais ---------------------------------------------------------------------------------------
alter table clinica.canais add column if not exists entrada text;  -- landing | intake-site assinado | whatsapp | api
alter table clinica.canais drop constraint if exists canais_tipo_check;
alter table clinica.canais add constraint canais_tipo_check
  check (tipo = any (array['direto', 'parceiro', 'midia', 'indicacao', 'empresa', 'parceiro_cuidado']));

update clinica.canais set entrada = 'landing' where codigo = 'direto' and entrada is null;
update clinica.canais set entrada = 'intake-site assinado' where codigo = 'bolt' and entrada is null;

insert into clinica.canais (codigo, nome, tipo, ativo, entrada, observacao, mostrar_nome) values
  ('meta_ads',   'Mídia paga Meta (Instagram/Facebook)', 'midia',            true,  'landing', 'Campanhas pagas. Sem dados de saúde no pixel.', false),
  ('google_ads', 'Mídia paga Google',                    'midia',            true,  'landing', 'Campanhas pagas de busca e YouTube.', false),
  ('organico',   'Busca e redes (orgânico)',             'midia',            true,  'landing', 'Google orgânico, redes sociais sem campanha.', false),
  ('indicacao',  'Indicação de paciente',                'indicacao',        true,  'landing', 'Links de indicação. Sem recompensa atrelada a prescrição.', false),
  ('empresa',    'Empresas (B2B)',                       'empresa',          false, 'landing', 'Programas corporativos. Planejado.', false),
  ('wellhub',    'Wellhub (parceria de cuidado)',        'parceiro_cuidado', false, 'landing', 'Planejado: atividade física e bem-estar.', false),
  ('totalpass',  'TotalPass (parceria de cuidado)',      'parceiro_cuidado', false, 'landing', 'Planejado: atividade física.', false),
  ('telavita',   'TelaVita (parceria de cuidado)',       'parceiro_cuidado', false, 'landing', 'Planejado: psicologia quando necessária.', false)
on conflict (codigo) do nothing;

-- 2. Campanhas -------------------------------------------------------------------------------------
create table if not exists clinica.campanhas (
  codigo      text primary key check (codigo ~ '^[a-z0-9_-]{2,60}$'),
  canal       text not null references clinica.canais(codigo),
  nome        text not null,
  inicio      date,
  fim         date,
  ativo       boolean not null default true,
  observacao  text,
  created_at  timestamptz not null default now()
);

insert into clinica.campanhas (codigo, canal, nome, inicio, observacao) values
  ('lancamento_dez26',    'bolt',       'Bolt · lançamento dez/2026', '2026-12-07', 'Link da Bolt para a landing: ?canal=bolt&campanha=lancamento_dez26'),
  ('meta_lancamento',     'meta_ads',   'Meta · lançamento',          '2026-12-07', null),
  ('google_marca',        'google_ads', 'Google · busca pela marca',  '2026-12-07', null),
  ('indicacao_pacientes', 'indicacao',  'Indique a Homie',            null,         'Planejado')
on conflict (codigo) do nothing;

-- 3. Origem de cada entrada -------------------------------------------------------------------------
create table if not exists clinica.origens (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  tipo            text not null check (tipo in ('avaliacao', 'lead_calculadora', 'whatsapp_direto', 'parceiro_intake')),
  codigo          text unique,
  canal           text not null references clinica.canais(codigo),
  canal_recebido  text,
  campanha        text,
  parceiro        text,
  ref_botao       text,
  cta             text,
  objetivo        text,
  utm             jsonb,
  gclid           text,
  fbclid          text,
  landing         text,
  referrer        text,
  primeiro_toque  jsonb,
  ultimo_toque    jsonb,
  paciente_id     uuid references clinica.pacientes(id) on delete set null,
  wa_id           text,
  vinculado_em    timestamptz,
  ip_hash         text
);
create index if not exists origens_canal_idx    on clinica.origens (canal, created_at);
create index if not exists origens_wa_idx       on clinica.origens (wa_id);
create index if not exists origens_paciente_idx on clinica.origens (paciente_id);

-- 4. Contatos da calculadora (não são pacientes) -------------------------------------------------------
create table if not exists clinica.leads_calculadora (
  id                    uuid primary key default gen_random_uuid(),
  created_at            timestamptz not null default now(),
  origem_id             uuid references clinica.origens(id) on delete set null,
  nome                  text,
  email                 text,
  whatsapp              text,
  situacao              text check (situacao in ('em_tratamento', 'pensando_parar', 'ja_parei')),
  consent_resumo        boolean not null,
  consent_conteudo      boolean not null default false,
  versao_consentimento  text,
  entradas              jsonb,
  excluir_em            timestamptz not null default (now() + interval '12 months'),
  constraint lead_tem_contato check (coalesce(email, '') <> '' or coalesce(whatsapp, '') <> ''),
  constraint lead_consentiu check (consent_resumo)
);

-- 5. Limite de envios por IP (anti-abuso simples) ---------------------------------------------------
create table if not exists clinica.intake_limite (
  ip_hash  text not null,
  janela   timestamptz not null,
  total    int not null default 0,
  primary key (ip_hash, janela)
);

create or replace function clinica.registrar_tentativa(p_ip_hash text, p_limite int default 6)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_janela timestamptz := date_trunc('hour', now()) + floor(extract(minute from now()) / 10) * interval '10 minutes';
        v_total int;
begin
  insert into clinica.intake_limite (ip_hash, janela, total) values (p_ip_hash, v_janela, 1)
  on conflict (ip_hash, janela) do update set total = clinica.intake_limite.total + 1
  returning total into v_total;
  delete from clinica.intake_limite where janela < now() - interval '1 day';
  return v_total <= p_limite;
end $$;

-- 6. Código curto da avaliação (HM-XXXXX, sem letras ambíguas) -------------------------------------
create or replace function clinica.gerar_codigo_avaliacao()
returns text language plpgsql set search_path = '' as $$
declare alfabeto text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; c text;
begin
  loop
    c := 'HM-' || (select string_agg(substr(alfabeto, 1 + floor(random() * length(alfabeto))::int, 1), '') from generate_series(1, 5));
    exit when not exists (select 1 from clinica.origens where codigo = c);
  end loop;
  return c;
end $$;

-- 7. Funil por origem (console e relatórios) --------------------------------------------------------
create or replace view clinica.v_funil_origem with (security_invoker = true) as
select
  date_trunc('week', o.created_at)::date             as semana,
  o.canal,
  coalesce(o.campanha, '(sem campanha)')             as campanha,
  count(*) filter (where o.tipo = 'avaliacao')        as avaliacoes_enviadas,
  count(*) filter (where o.tipo = 'avaliacao' and o.wa_id is not null) as conversas_abertas,
  count(*) filter (where o.tipo = 'whatsapp_direto')  as whatsapp_direto,
  count(*) filter (where o.tipo = 'lead_calculadora') as leads_calculadora,
  count(*) filter (where o.tipo = 'parceiro_intake')  as encaminhados_parceiro,
  count(distinct o.paciente_id)                       as pacientes
from clinica.origens o
group by 1, 2, 3;

-- 8. Segurança: só o servidor (service_role) lê e escreve ---------------------------------------------
alter table clinica.campanhas          enable row level security;
alter table clinica.origens            enable row level security;
alter table clinica.leads_calculadora  enable row level security;
alter table clinica.intake_limite      enable row level security;
revoke all on clinica.campanhas, clinica.origens, clinica.leads_calculadora, clinica.intake_limite, clinica.v_funil_origem from anon, authenticated;
grant select, insert, update, delete on clinica.campanhas, clinica.origens, clinica.leads_calculadora, clinica.intake_limite to service_role;
grant select on clinica.v_funil_origem to service_role;
revoke all on function clinica.registrar_tentativa(text, int), clinica.gerar_codigo_avaliacao() from public, anon, authenticated;
grant execute on function clinica.registrar_tentativa(text, int), clinica.gerar_codigo_avaliacao() to service_role;

-- 9. Retenção: contatos da calculadora apagados após 12 meses (dado de saúde, LGPD) ----------------
select cron.schedule('homie-limpar-leads-calculadora', '17 3 * * *', $$delete from clinica.leads_calculadora where excluir_em < now()$$);
