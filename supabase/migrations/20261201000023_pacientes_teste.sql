-- Pacientes de teste: separados da operação real.
-- Regra: número fictício do Simulador (55000…) é sempre teste; o administrador também pode marcar/desmarcar à mão.
-- Efeito: fora dos indicadores (sempre) e fora das filas, do kanban e das tarefas (a menos que o console peça para mostrar).

alter table clinica.pacientes add column if not exists teste boolean not null default false;
update clinica.pacientes set teste = true where wa_id like '55000%' and not teste;
create index if not exists pacientes_teste_idx on clinica.pacientes (teste) where teste;

create or replace function clinica.marcar_teste() returns trigger language plpgsql as $$
begin
  if new.wa_id like '55000%' then new.teste := true; end if;
  return new;
end $$;
drop trigger if exists trg_marcar_teste on clinica.pacientes;
create trigger trg_marcar_teste before insert or update of wa_id on clinica.pacientes
  for each row execute function clinica.marcar_teste();

-- Acrescenta a coluna "teste" ao fim das views (create or replace só aceita colunas novas no final).
do $$
declare d text; n text;
begin
  d := pg_get_viewdef('clinica.v_tarefas'::regclass);
  n := replace(d, E'    p.canal\n   FROM', E'    p.canal,\n    p.teste\n   FROM');
  if n = d then raise exception 'v_tarefas: ponto de inserção não encontrado'; end if;
  execute 'create or replace view clinica.v_tarefas with (security_invoker = true) as ' || n;

  d := pg_get_viewdef('clinica.v_fila_clinica'::regclass);
  n := replace(d, E'    t.created_at\n   FROM', E'    t.created_at,\n    p.teste\n   FROM');
  if n = d then raise exception 'v_fila_clinica: ponto de inserção não encontrado'; end if;
  execute 'create or replace view clinica.v_fila_clinica with (security_invoker = true) as ' || n;

  d := pg_get_viewdef('clinica.v_kanban'::regclass);
  n := regexp_replace(d, E'END AS proxima_acao\\n   FROM c;?\\s*$',
         E'END AS proxima_acao,\n    (SELECT px.teste FROM clinica.pacientes px WHERE px.id = c.id) AS teste\n   FROM c');
  if n = d then raise exception 'v_kanban: ponto de inserção não encontrado'; end if;
  execute 'create or replace view clinica.v_kanban with (security_invoker = true) as ' || n;
end $$;

-- Indicadores: pacientes de teste nunca entram.
do $$
declare d text; n text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'clinica' and p.proname = 'indicadores';
  n := replace(d, 'where (p_canal is null or v.canal = p_canal)', 'where not p.teste and (p_canal is null or v.canal = p_canal)');
  if n = d then raise exception 'indicadores: filtro não encontrado'; end if;
  execute n;
end $$;
revoke all on function clinica.indicadores(text, text) from public, anon, authenticated;
grant execute on function clinica.indicadores(text, text) to service_role;
