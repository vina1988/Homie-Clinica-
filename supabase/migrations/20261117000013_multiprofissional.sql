-- v0.9: equipe multiprofissional (medicina, enfermagem, nutrição, psicologia, educação física) com acesso por profissão.
-- Normas verificadas em 17/11/2026 (a direção técnica e o jurídico confirmam antes do uso):
--  • Medicina: Res. CFM 2.314/2022 (telemedicina) e 2.299/2021 (documentos eletrônicos)
--  • Enfermagem: Res. Cofen 696/2022 (alterada pelas 707/2022 e 717/2023): registro ativo no Coren; registro da consulta mediada por TIC
--  • Nutrição: Res. CFN 760/2023 (telenutrição): TCLE antes do primeiro atendimento
--  • Psicologia: Res. CFP 9/2024 (serviços por TDICs) e Res. CFP 5/2025: em serviço multiprofissional, o prontuário único recebe só
--    o necessário ao trabalho; o restante fica em arquivo sigiloso da psicologia
--  • Educação física: Res. Confef 542/2024 (serviços a distância): registro ativo no sistema Confef/CREFs
-- Receita de medicamento continua exclusiva de médico (gatilho tg_receita_valida e política rx_cria).

alter type clinica.dominio add value if not exists 'enfermagem';
alter type clinica.tipo_consentimento add value if not exists 'tcle_telenutricao';

-- ---------- Registro profissional por papel ----------
alter table clinica.profissionais
  add column if not exists registro_verificado_em timestamptz,   -- conferência no cadastro do conselho
  add column if not exists registro_verificado_por uuid references clinica.profissionais(id);

create or replace function clinica.conselho_do_papel(p clinica.papel) returns text language sql immutable as $$
  select case p::text when 'medico' then 'CRM' when 'diretor_tecnico' then 'CRM' when 'enfermagem' then 'COREN'
    when 'nutricionista' then 'CRN' when 'psicologo' then 'CRP' when 'educador_fisico' then 'CREF' else null end
$$;

create or replace function clinica.tg_profissional_registro() returns trigger language plpgsql set search_path = clinica, public as $$
declare esperado text := clinica.conselho_do_papel(new.papel);
begin
  if esperado is null then
    new.conselho := null; return new;             -- suporte/atendimento administrativo: sem registro e sem acesso clínico
  end if;
  new.conselho := upper(coalesce(new.conselho, esperado));
  if new.conselho <> esperado then raise exception 'papel % exige registro no %, não no %', new.papel, esperado, new.conselho; end if;
  if new.ativo and (coalesce(trim(new.registro), '') = '' or new.uf is null) then
    raise exception 'profissional de saúde ativo precisa de número de registro e UF do %', esperado;
  end if;
  -- trocar número ou UF invalida a conferência anterior
  if tg_op = 'UPDATE' and (new.registro is distinct from old.registro or new.uf is distinct from old.uf) then
    new.registro_verificado_em := null; new.registro_verificado_por := null;
  end if;
  return new;
end $$;
drop trigger if exists profissional_registro on clinica.profissionais;
create trigger profissional_registro before insert or update on clinica.profissionais for each row execute function clinica.tg_profissional_registro();

-- ---------- Quem registra em cada área ----------
-- Cada profissional escreve na sua área. Leitura do prontuário único segue para toda a equipe clínica.
create or replace function clinica.pode_registrar(d clinica.dominio) returns boolean language sql stable set search_path = '' as $$
  select coalesce(case d::text
    when 'medico' then clinica.meu_papel()::text in ('medico','diretor_tecnico')
    when 'enfermagem' then clinica.meu_papel()::text = 'enfermagem'
    when 'nutricional' then clinica.meu_papel()::text = 'nutricionista'
    when 'mental' then clinica.meu_papel()::text = 'psicologo'
    when 'fisico' then clinica.meu_papel()::text = 'educador_fisico'
  end, false)
$$;
grant execute on function clinica.pode_registrar(clinica.dominio) to authenticated;

drop policy if exists at_cria on clinica.atendimentos;
create policy at_cria on clinica.atendimentos for insert to authenticated
  with check (clinica.e_clinico() and profissional_id = clinica.meu_id() and clinica.pode_registrar(dominio));

drop policy if exists pc_escreve on clinica.planos_cuidado;
create policy pc_cria on clinica.planos_cuidado for insert to authenticated with check (clinica.pode_registrar(dominio));
create policy pc_edita on clinica.planos_cuidado for update to authenticated using (clinica.pode_registrar(dominio)) with check (clinica.pode_registrar(dominio));

-- Profissional precisa estar no papel certo para a área, também quando o registro vem do backend (service role)
create or replace function clinica.tg_atendimento_area() returns trigger language plpgsql set search_path = clinica, public as $$
declare v_papel text; v_ativo boolean;
begin
  select papel::text, ativo into v_papel, v_ativo from clinica.profissionais where id = new.profissional_id;
  if not coalesce(v_ativo, false) then raise exception 'profissional inativo ou inexistente'; end if;
  if not (case new.dominio::text
      when 'medico' then v_papel in ('medico','diretor_tecnico') when 'enfermagem' then v_papel = 'enfermagem'
      when 'nutricional' then v_papel = 'nutricionista' when 'mental' then v_papel = 'psicologo'
      when 'fisico' then v_papel = 'educador_fisico' else false end) then
    raise exception 'papel % não registra atendimento na área %', v_papel, new.dominio;
  end if;
  -- Telenutrição: TCLE aceito antes do primeiro atendimento (Res. CFN 760/2023)
  if new.dominio::text = 'nutricional' and new.modalidade::text <> 'presencial' and not exists (
      select 1 from clinica.consentimentos c where c.paciente_id = new.paciente_id and c.tipo::text = 'tcle_telenutricao' and c.aceito) then
    raise exception 'telenutrição exige o TCLE aceito pelo paciente antes do atendimento';
  end if;
  return new;
end $$;
drop trigger if exists atendimento_area on clinica.atendimentos;
create trigger atendimento_area before insert on clinica.atendimentos for each row execute function clinica.tg_atendimento_area();

-- ---------- Psicologia: arquivo sigiloso separado do prontuário único ----------
-- No prontuário único (atendimentos) a psicologia registra só o necessário para a equipe (Res. CFP 5/2025, art. 15).
-- O registro completo fica aqui, visível apenas para psicólogos. O paciente tem acesso ao próprio registro mediante pedido.
create table if not exists clinica.registros_psicologia (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete restrict,
  atendimento_id uuid references clinica.atendimentos(id),
  profissional_id uuid not null references clinica.profissionais(id),
  conteudo text not null,
  assinado_em timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists registros_psicologia_pac on clinica.registros_psicologia (paciente_id, criado_em desc);
alter table clinica.registros_psicologia enable row level security;
create policy rpsi_le on clinica.registros_psicologia for select to authenticated using (clinica.meu_papel()::text = 'psicologo');
create policy rpsi_cria on clinica.registros_psicologia for insert to authenticated
  with check (clinica.meu_papel()::text = 'psicologo' and profissional_id = clinica.meu_id());
grant select, insert on clinica.registros_psicologia to authenticated;
grant all on clinica.registros_psicologia to service_role;

-- assinado não muda; nunca apaga (guarda mínima do prontuário: Lei 13.787/2018)
create or replace function clinica.tg_registro_psi_imutavel() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'registro da psicologia não pode ser apagado'; end if;
  if old.assinado_em is not null then raise exception 'registro da psicologia assinado não pode ser alterado'; end if;
  return new;
end $$;
drop trigger if exists registro_psi_imutavel on clinica.registros_psicologia;
create trigger registro_psi_imutavel before update or delete on clinica.registros_psicologia for each row execute function clinica.tg_registro_psi_imutavel();
-- Auditoria sem o conteúdo: a trilha geral (tg_auditoria) copia a linha inteira e é lida pela direção técnica médica.
create or replace function clinica.tg_auditoria_psi() returns trigger language plpgsql security definer set search_path = clinica, public as $$
begin
  insert into clinica.auditoria (ator, acao, tabela, registro_id, dados)
  values (auth.uid(), tg_op, tg_table_name, new.id, jsonb_build_object('paciente_id', new.paciente_id, 'profissional_id', new.profissional_id, 'assinado', new.assinado_em is not null));
  return new;
end $$;
create trigger aud_registros_psicologia after insert or update on clinica.registros_psicologia for each row execute function clinica.tg_auditoria_psi();

-- ---------- Visão de equipe por profissão (para o console e a escala) ----------
create or replace view clinica.v_equipe with (security_invoker = true) as
select pr.id, pr.nome, pr.papel, pr.conselho, pr.registro, pr.uf, pr.ativo, pr.registro_verificado_em,
  case pr.papel::text when 'medico' then 'Medicina' when 'diretor_tecnico' then 'Medicina (direção técnica)' when 'enfermagem' then 'Enfermagem'
    when 'nutricionista' then 'Nutrição' when 'psicologo' then 'Psicologia' when 'educador_fisico' then 'Educação física' else 'Atendimento administrativo' end as profissao,
  (pr.conselho is not null and pr.registro_verificado_em is null) as registro_pendente_conferencia
from clinica.profissionais pr;
grant select on clinica.v_equipe to authenticated;
grant all on clinica.v_equipe to service_role;

-- search_path fixo (alerta de segurança do Supabase)
alter function clinica.conselho_do_papel(clinica.papel) set search_path = '';
alter function clinica.tg_registro_psi_imutavel() set search_path = '';
