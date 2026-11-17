-- v0.5: parecer de seguimento (motor por bula/diretriz + IA de interpretação) e decisão médica sobre ele
-- Res. CFM 2.454/2026 (em vigor desde ago/2026): IA como apoio; decisão, concordância e justificativa do médico registradas.
create table if not exists clinica.pareceres (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  tarefa_id uuid references clinica.tarefas(id) on delete set null,
  versao_motor text not null,
  entrada jsonb not null,                -- dados usados pelo motor (reprodutibilidade)
  motor jsonb not null,                  -- achados, conduta, racional, referências
  ia jsonb,                              -- interpretação da IA (ou só regras), com origem
  modelo text,                           -- modelo de IA usado, se houve
  conduta_sugerida text not null,
  dose_sugerida_mg numeric,
  prioridade clinica.prioridade not null default 'normal',
  -- decisão médica
  decidido_por uuid references clinica.profissionais(id),
  decidido_em timestamptz,
  conduta_final text,
  dose_final_mg numeric,
  concordancia text check (concordancia in ('concorda','parcial','discorda')),
  justificativa text,
  atendimento_id uuid references clinica.atendimentos(id),
  created_at timestamptz not null default now()
);
create index if not exists pareceres_paciente on clinica.pareceres (paciente_id, created_at desc);
alter table clinica.pareceres enable row level security;
create policy pareceres_le on clinica.pareceres for select to authenticated using (clinica.e_clinico());
create policy pareceres_decide on clinica.pareceres for update to authenticated using (clinica.e_medico()) with check (clinica.e_medico());
grant select, update on clinica.pareceres to authenticated;
grant all on clinica.pareceres to service_role;

-- decisão assinada é imutável (mesmo princípio do atendimento)
create or replace function clinica.parecer_imutavel() returns trigger language plpgsql set search_path = clinica, public as $$
begin
  if old.decidido_em is not null then raise exception 'parecer já decidido: crie um novo parecer'; end if;
  if new.conduta_final is not null and new.conduta_final <> old.conduta_sugerida and coalesce(length(trim(new.justificativa)), 0) < 10 then
    raise exception 'conduta diferente da sugerida exige justificativa (Res. CFM 2.454/2026)';
  end if;
  return new;
end $$;
drop trigger if exists parecer_imutavel on clinica.pareceres;
create trigger parecer_imutavel before update on clinica.pareceres for each row execute function clinica.parecer_imutavel();

-- indicador de concordância médico × motor (governança da IA)
create or replace view clinica.v_concordancia_motor with (security_invoker = true) as
select date_trunc('week', decidido_em) as semana, conduta_sugerida,
  count(*) as decididos,
  count(*) filter (where concordancia = 'concorda' and conduta_final = conduta_sugerida) as aceitos,
  count(*) filter (where conduta_final <> conduta_sugerida) as divergentes
from clinica.pareceres where decidido_em is not null group by 1, 2;
grant select on clinica.v_concordancia_motor to authenticated;
grant all on clinica.v_concordancia_motor to service_role;
