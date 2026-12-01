-- CPF só vive no cadastro (pacientes.cpf), onde a receita e o PDF assinado o leem.
-- Em histórico de mensagens, tarefas e registros de IA ele não serve a nada e só aumenta a exposição (LGPD, minimização).
-- Proteção no banco: qualquer CPF válido gravado nessas tabelas vira ***.***.***-NN, venha de onde vier.

create or replace function clinica.cpf_valido(d text) returns boolean
language plpgsql immutable as $$
declare s int; r int; i int;
begin
  if d !~ '^[0-9]{11}$' or d ~ '^(.)\1{10}$' then return false; end if;
  s := 0; for i in 1..9 loop s := s + substr(d, i, 1)::int * (11 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  if r <> substr(d, 10, 1)::int then return false; end if;
  s := 0; for i in 1..10 loop s := s + substr(d, i, 1)::int * (12 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  return r = substr(d, 11, 1)::int;
end $$;

create or replace function clinica.mascarar_cpf(t text) returns text
language plpgsql immutable as $$
declare m text[];
begin
  if t is null or t !~ '[0-9]{3}' then return t; end if;
  for m in select regexp_matches(t, '(?<![0-9])(([0-9]{3})\.?([0-9]{3})\.?([0-9]{3})-?([0-9]{2}))(?![0-9])', 'g') loop
    if clinica.cpf_valido(m[2] || m[3] || m[4] || m[5]) then
      t := replace(t, m[1], '***.***.***-' || m[5]);
    end if;
  end loop;
  return t;
end $$;

create or replace function clinica.tg_mascarar_cpf() returns trigger
language plpgsql as $$
begin
  if tg_table_name = 'mensagens' then
    new.conteudo := clinica.mascarar_cpf(new.conteudo);
    if new.payload ? 'text' and (new.payload->'text') ? 'body' then
      new.payload := jsonb_set(new.payload, '{text,body}', to_jsonb(clinica.mascarar_cpf(new.payload->'text'->>'body')));
    end if;
  elsif tg_table_name = 'tarefas' then
    new.descricao := clinica.mascarar_cpf(new.descricao);
  elsif tg_table_name = 'interacoes_ia' then
    new.entrada := clinica.mascarar_cpf(new.entrada);
  elsif tg_table_name = 'ia_saidas' then
    new.entrada := clinica.mascarar_cpf(new.entrada);
    new.proposta := clinica.mascarar_cpf(new.proposta);
    new.final := clinica.mascarar_cpf(new.final);
  end if;
  return new;
end $$;

drop trigger if exists mascarar_cpf on clinica.mensagens;
create trigger mascarar_cpf before insert or update on clinica.mensagens for each row execute function clinica.tg_mascarar_cpf();
drop trigger if exists mascarar_cpf on clinica.tarefas;
create trigger mascarar_cpf before insert or update of descricao on clinica.tarefas for each row execute function clinica.tg_mascarar_cpf();
drop trigger if exists mascarar_cpf on clinica.interacoes_ia;
create trigger mascarar_cpf before insert or update on clinica.interacoes_ia for each row execute function clinica.tg_mascarar_cpf();
drop trigger if exists mascarar_cpf on clinica.ia_saidas;
create trigger mascarar_cpf before insert or update of entrada, proposta, final on clinica.ia_saidas for each row execute function clinica.tg_mascarar_cpf();

-- Histórico existente: mascara e registra na auditoria quantas linhas mudaram (sem guardar o CPF)
do $$
declare n_msg int; n_tar int; n_ia int; n_sai int;
begin
  update clinica.mensagens set conteudo = conteudo
    where conteudo ~ '[0-9]{3}\.?[0-9]{3}\.?[0-9]{3}-?[0-9]{2}' and clinica.mascarar_cpf(conteudo) <> conteudo
       or (payload->'text'->>'body') ~ '[0-9]{3}\.?[0-9]{3}\.?[0-9]{3}-?[0-9]{2}' and clinica.mascarar_cpf(payload->'text'->>'body') <> (payload->'text'->>'body');
  get diagnostics n_msg = row_count;
  update clinica.tarefas set descricao = descricao where clinica.mascarar_cpf(descricao) <> descricao;
  get diagnostics n_tar = row_count;
  update clinica.interacoes_ia set entrada = entrada where clinica.mascarar_cpf(entrada) <> entrada;
  get diagnostics n_ia = row_count;
  update clinica.ia_saidas set entrada = entrada where clinica.mascarar_cpf(entrada) <> entrada or clinica.mascarar_cpf(proposta) <> proposta or clinica.mascarar_cpf(final) <> final;
  get diagnostics n_sai = row_count;
  insert into clinica.auditoria (acao, tabela, dados) values ('CPF_MASCARADO_HISTORICO', 'mensagens,tarefas,interacoes_ia,ia_saidas',
    jsonb_build_object('mensagens', n_msg, 'tarefas', n_tar, 'interacoes_ia', n_ia, 'ia_saidas', n_sai,
      'motivo', 'minimização LGPD: CPF permanece só em pacientes.cpf; conteúdo clínico das mensagens não foi alterado'));
end $$;
