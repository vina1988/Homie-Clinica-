-- v0.8: dados obrigatórios da receita e registro da receita emitida em plataforma integrada ao SNCR (Memed/Mevo).
-- RDC 1.000/2025: CPF obrigatório; numeração SNCR obrigatória nas receitas RET eletrônicas a partir de 04/03/2027.
-- RDC 973/2025 + IN 360/2025: receita de GLP-1 retida, validade de 90 dias.
alter table clinica.pacientes
  add column if not exists cep text,
  add column if not exists logradouro text,
  add column if not exists numero text,
  add column if not exists complemento text,
  add column if not exists bairro text,
  add column if not exists endereco_validado boolean not null default false,
  add column if not exists nome_mae text,
  add column if not exists tabagismo text check (tabagismo in ('nunca','ex','atual'));

alter table clinica.receitas
  add column if not exists apresentacao_id text,
  add column if not exists dose_mg numeric,
  add column if not exists semanas int,
  add column if not exists posologia text,
  add column if not exists quantidade int,
  add column if not exists numero_sncr text check (numero_sncr is null or numero_sncr ~ '^\d{4}\.\d-\d{2}\.\d{9}$'),
  add column if not exists codigo_receita text,       -- token/código da plataforma (ex.: Memed Lq8jZ5, Mevo MFTANAR)
  add column if not exists link_receita text,
  add column if not exists emitida_em timestamptz,
  add column if not exists enviada_paciente_em timestamptz;

-- a partir de 04/03/2027 o número SNCR passa a ser obrigatório na receita eletrônica registrada como assinada
create or replace function clinica.receita_regras() returns trigger language plpgsql set search_path = clinica, public as $$
begin
  if new.status = 'assinada' and new.plataforma_externa is not null and new.plataforma_externa <> 'prototipo' then
    if new.codigo_receita is null and new.link_receita is null then raise exception 'informe o código ou o link da receita emitida'; end if;
    if now() >= '2027-03-04'::timestamptz and new.numero_sncr is null then raise exception 'número SNCR obrigatório a partir de 04/03/2027 (RDC 1.000/2025)'; end if;
  end if;
  return new;
end $$;
drop trigger if exists receita_regras on clinica.receitas;
create trigger receita_regras before insert or update on clinica.receitas for each row execute function clinica.receita_regras();
