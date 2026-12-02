-- Leads das ferramentas educativas da landing (página /ferramentas.html).
-- Reaproveita clinica.leads_calculadora (mesma base legal, consentimento e exclusão em 12 meses),
-- com a coluna ferramenta dizendo de qual widget veio. Nulo = calculadora de manutenção.
alter table clinica.leads_calculadora add column if not exists ferramenta text;
alter table clinica.leads_calculadora drop constraint if exists leads_calculadora_ferramenta_check;
alter table clinica.leads_calculadora add constraint leads_calculadora_ferramenta_check
  check (ferramenta is null or ferramenta in ('imc','gasto','proteina','passos','hba1c','caneta'));
comment on column clinica.leads_calculadora.ferramenta is 'Widget de origem na página Ferramentas; nulo = calculadora de manutenção';

alter table clinica.origens drop constraint if exists origens_tipo_check;
alter table clinica.origens add constraint origens_tipo_check
  check (tipo in ('avaliacao','lead_calculadora','lead_ferramenta','whatsapp_direto','parceiro_intake'));

create or replace view clinica.v_funil_origem with (security_invoker = true) as
 select date_trunc('week', created_at)::date as semana,
    canal,
    coalesce(campanha, '(sem campanha)') as campanha,
    count(*) filter (where tipo = 'avaliacao') as avaliacoes_enviadas,
    count(*) filter (where tipo = 'avaliacao' and wa_id is not null) as conversas_abertas,
    count(*) filter (where tipo = 'whatsapp_direto') as whatsapp_direto,
    count(*) filter (where tipo = 'lead_calculadora') as leads_calculadora,
    count(*) filter (where tipo = 'parceiro_intake') as encaminhados_parceiro,
    count(distinct paciente_id) as pacientes,
    count(*) filter (where tipo = 'lead_ferramenta') as leads_ferramentas
   from clinica.origens o
  group by (date_trunc('week', created_at)::date), canal, (coalesce(campanha, '(sem campanha)'));
grant select on clinica.v_funil_origem to service_role;
