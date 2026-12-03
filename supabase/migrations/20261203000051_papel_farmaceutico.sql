-- Farmacêutico: registro no CRF; registra atendimentos e plano na área farmacêutica (acompanhamento farmacoterapêutico,
-- conciliação de medicamentos, orientação de uso e armazenamento, manejo de efeitos). Vê a prescrição, não decide nem prescreve.
-- Base: Res. CFF 585/2013 (atribuições clínicas), 586/2013 (prescrição farmacêutica, restrita a isentos de prescrição) e 727/2022 (telefarmácia).
create or replace function clinica.conselho_do_papel(p clinica.papel) returns text language sql immutable set search_path to '' as $$
  select case p::text when 'medico' then 'CRM' when 'diretor_tecnico' then 'CRM' when 'enfermagem' then 'COREN'
    when 'nutricionista' then 'CRN' when 'psicologo' then 'CRP' when 'educador_fisico' then 'CREF' when 'farmaceutico' then 'CRF' else null end
$$;

create or replace function clinica.pode_registrar(d clinica.dominio) returns boolean language sql stable set search_path to '' as $$
  select coalesce(case d::text
    when 'medico' then clinica.meu_papel()::text in ('medico','diretor_tecnico')
    when 'enfermagem' then clinica.meu_papel()::text = 'enfermagem'
    when 'nutricional' then clinica.meu_papel()::text = 'nutricionista'
    when 'mental' then clinica.meu_papel()::text = 'psicologo'
    when 'fisico' then clinica.meu_papel()::text = 'educador_fisico'
    when 'farmaceutico' then clinica.meu_papel()::text = 'farmaceutico'
  end, false)
$$;

create or replace function clinica.tg_atendimento_area() returns trigger language plpgsql set search_path to 'clinica', 'public' as $$
declare v_papel text; v_ativo boolean;
begin
  select papel::text, ativo into v_papel, v_ativo from clinica.profissionais where id = new.profissional_id;
  if not coalesce(v_ativo, false) then raise exception 'profissional inativo ou inexistente'; end if;
  if not (case new.dominio::text
      when 'medico' then v_papel in ('medico','diretor_tecnico') when 'enfermagem' then v_papel = 'enfermagem'
      when 'nutricional' then v_papel = 'nutricionista' when 'mental' then v_papel = 'psicologo'
      when 'fisico' then v_papel = 'educador_fisico' when 'farmaceutico' then v_papel = 'farmaceutico' else false end) then
    raise exception 'papel % não registra atendimento na área %', v_papel, new.dominio;
  end if;
  if new.dominio::text = 'nutricional' and new.modalidade::text <> 'presencial' and not exists (
      select 1 from clinica.consentimentos c where c.paciente_id = new.paciente_id and c.tipo::text = 'tcle_telenutricao' and c.aceito) then
    raise exception 'telenutrição exige o TCLE aceito pelo paciente antes do atendimento';
  end if;
  return new;
end $$;

-- Acessos padrão (ajustáveis por pessoa em Equipe e acessos)
insert into clinica.permissoes_perfil (papel, modulo, nivel) values
  ('farmaceutico','fila','editar'),('farmaceutico','ficha','editar'),('farmaceutico','prescricao','ver'),('farmaceutico','seguimento','editar'),
  ('farmaceutico','conversa','editar'),('farmaceutico','protocolo','ver'),('farmaceutico','indicadores','nenhum'),('farmaceutico','equipe','nenhum'),('farmaceutico','auditoria','nenhum')
on conflict do nothing;
