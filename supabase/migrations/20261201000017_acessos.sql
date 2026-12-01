-- Acessos por perfil e módulo (RBAC), com ajuste individual por profissional.
-- Princípio do mínimo necessário (LGPD art. 6º, III); autoria e rastreabilidade do prontuário (Lei 13.787/2018; CFM).
-- O servidor (Edge Functions) confere a permissão a cada ação; a tabela é a fonte única para o console e para o servidor.

alter type clinica.papel add value if not exists 'gestor';          -- administra equipe e indicadores, sem acesso clínico

alter table clinica.profissionais add column if not exists email text;
alter table clinica.profissionais add column if not exists telefone text;
alter table clinica.profissionais add column if not exists criado_por uuid references clinica.profissionais(id);
alter table clinica.profissionais add column if not exists desativado_em timestamptz;
create unique index if not exists profissionais_email_uniq on clinica.profissionais (lower(email)) where email is not null;

-- Níveis em ordem crescente de poder
create table if not exists clinica.niveis_acesso (nivel text primary key, ordem int not null unique, descricao text not null);
insert into clinica.niveis_acesso values
  ('nenhum', 0, 'Não vê o módulo'),
  ('ver', 1, 'Só leitura'),
  ('editar', 2, 'Registra e altera dados do módulo'),
  ('decidir', 3, 'Toma decisões do módulo (ex.: conduta, receita, conclusão de tarefa clínica)'),
  ('administrar', 4, 'Configura o módulo e aprova conteúdo (ex.: protocolo, respostas prontas, acessos)')
on conflict (nivel) do nothing;

create table if not exists clinica.modulos (modulo text primary key, nome text not null, descricao text not null, ordem int not null);
insert into clinica.modulos values
  ('fila', 'Fila e tarefas', 'Kanban de pacientes, tarefas e prazos', 1),
  ('ficha', 'Ficha clínica', 'Prontuário: respostas, avaliação, histórico, exames e arquivos', 2),
  ('prescricao', 'Prescrição', 'Salvaguardas, TCLE, dados da receita e emissão', 3),
  ('seguimento', 'Seguimento', 'Check-ins, pareceres e decisões de acompanhamento', 4),
  ('conversa', 'Conversa', 'Mensagens com o paciente pelo WhatsApp', 5),
  ('protocolo', 'Protocolo e respostas', 'Respostas prontas (FAQ), árvore de perguntas e política clínica', 6),
  ('indicadores', 'Indicadores', 'Painel por canal, coorte e qualidade', 7),
  ('equipe', 'Equipe e acessos', 'Cadastro de profissionais, perfis e permissões', 8),
  ('auditoria', 'Auditoria', 'Trilha de acessos e alterações', 9)
on conflict (modulo) do nothing;

-- Matriz padrão por perfil
create table if not exists clinica.permissoes_perfil (
  papel text not null, modulo text not null references clinica.modulos(modulo), nivel text not null references clinica.niveis_acesso(nivel),
  primary key (papel, modulo)
);
insert into clinica.permissoes_perfil (papel, modulo, nivel) values
  -- diretor técnico: tudo
  ('diretor_tecnico','fila','administrar'),('diretor_tecnico','ficha','administrar'),('diretor_tecnico','prescricao','administrar'),
  ('diretor_tecnico','seguimento','administrar'),('diretor_tecnico','conversa','administrar'),('diretor_tecnico','protocolo','administrar'),
  ('diretor_tecnico','indicadores','administrar'),('diretor_tecnico','equipe','administrar'),('diretor_tecnico','auditoria','administrar'),
  -- médico: decide e prescreve; vê protocolo e indicadores
  ('medico','fila','decidir'),('medico','ficha','editar'),('medico','prescricao','decidir'),('medico','seguimento','decidir'),
  ('medico','conversa','editar'),('medico','protocolo','ver'),('medico','indicadores','ver'),('medico','equipe','nenhum'),('medico','auditoria','nenhum'),
  -- enfermagem: seguimento e conversa; vê prescrição, não decide
  ('enfermagem','fila','editar'),('enfermagem','ficha','editar'),('enfermagem','prescricao','ver'),('enfermagem','seguimento','editar'),
  ('enfermagem','conversa','editar'),('enfermagem','protocolo','ver'),('enfermagem','indicadores','ver'),('enfermagem','equipe','nenhum'),('enfermagem','auditoria','nenhum'),
  -- nutrição, psicologia, educação física: domínio próprio; sem prescrição
  ('nutricionista','fila','editar'),('nutricionista','ficha','editar'),('nutricionista','prescricao','nenhum'),('nutricionista','seguimento','editar'),
  ('nutricionista','conversa','editar'),('nutricionista','protocolo','ver'),('nutricionista','indicadores','nenhum'),('nutricionista','equipe','nenhum'),('nutricionista','auditoria','nenhum'),
  ('psicologo','fila','editar'),('psicologo','ficha','editar'),('psicologo','prescricao','nenhum'),('psicologo','seguimento','editar'),
  ('psicologo','conversa','editar'),('psicologo','protocolo','ver'),('psicologo','indicadores','nenhum'),('psicologo','equipe','nenhum'),('psicologo','auditoria','nenhum'),
  ('educador_fisico','fila','editar'),('educador_fisico','ficha','ver'),('educador_fisico','prescricao','nenhum'),('educador_fisico','seguimento','editar'),
  ('educador_fisico','conversa','editar'),('educador_fisico','protocolo','ver'),('educador_fisico','indicadores','nenhum'),('educador_fisico','equipe','nenhum'),('educador_fisico','auditoria','nenhum'),
  -- suporte (administrativo/atendimento): logística e conversa, sem conteúdo clínico
  ('suporte','fila','ver'),('suporte','ficha','nenhum'),('suporte','prescricao','nenhum'),('suporte','seguimento','nenhum'),
  ('suporte','conversa','editar'),('suporte','protocolo','nenhum'),('suporte','indicadores','ver'),('suporte','equipe','nenhum'),('suporte','auditoria','nenhum'),
  -- gestor: equipe e indicadores, sem conteúdo clínico
  ('gestor','fila','nenhum'),('gestor','ficha','nenhum'),('gestor','prescricao','nenhum'),('gestor','seguimento','nenhum'),
  ('gestor','conversa','nenhum'),('gestor','protocolo','nenhum'),('gestor','indicadores','ver'),('gestor','equipe','administrar'),('gestor','auditoria','ver')
on conflict (papel, modulo) do nothing;

-- Ajuste individual (mais ou menos poder que o perfil), sempre com justificativa e autor
create table if not exists clinica.permissoes_profissional (
  profissional_id uuid not null references clinica.profissionais(id) on delete cascade,
  modulo text not null references clinica.modulos(modulo), nivel text not null references clinica.niveis_acesso(nivel),
  justificativa text not null check (length(justificativa) >= 10),
  definido_por uuid references clinica.profissionais(id), definido_em timestamptz not null default now(),
  primary key (profissional_id, modulo)
);

-- Nível efetivo: ajuste individual, senão perfil; profissional inativo = nenhum
create or replace function clinica.nivel_de(p_profissional uuid, p_modulo text) returns text
language sql stable security definer set search_path = clinica, public as $$
  select case when not exists (select 1 from clinica.profissionais p where p.id = p_profissional and p.ativo) then 'nenhum'
    else coalesce(
      (select pp.nivel from clinica.permissoes_profissional pp where pp.profissional_id = p_profissional and pp.modulo = p_modulo),
      (select pf.nivel from clinica.permissoes_perfil pf join clinica.profissionais p on p.papel::text = pf.papel where p.id = p_profissional and pf.modulo = p_modulo),
      'nenhum') end
$$;

create or replace function clinica.pode(p_modulo text, p_nivel text) returns boolean
language sql stable security definer set search_path = clinica, public as $$
  select coalesce((select n1.ordem >= n2.ordem from clinica.niveis_acesso n1, clinica.niveis_acesso n2
    where n1.nivel = clinica.nivel_de(clinica.meu_id(), p_modulo) and n2.nivel = p_nivel), false)
$$;

-- Ajuste do papel "clínico": suporte e gestor não são clínicos
create or replace function clinica.e_clinico() returns boolean
language sql stable set search_path = '' as $$ select coalesce(clinica.meu_papel()::text not in ('suporte','gestor'), false) $$;

alter table clinica.niveis_acesso enable row level security;
alter table clinica.modulos enable row level security;
alter table clinica.permissoes_perfil enable row level security;
alter table clinica.permissoes_profissional enable row level security;
create policy na_le on clinica.niveis_acesso for select to authenticated using (clinica.meu_papel() is not null);
create policy mod_le on clinica.modulos for select to authenticated using (clinica.meu_papel() is not null);
create policy pperf_le on clinica.permissoes_perfil for select to authenticated using (clinica.meu_papel() is not null);
create policy pprof_le on clinica.permissoes_profissional for select to authenticated using (profissional_id = clinica.meu_id() or clinica.pode('equipe','ver'));

revoke all on function clinica.nivel_de(uuid, text) from public, anon;
revoke all on function clinica.pode(text, text) from public, anon;
grant execute on function clinica.nivel_de(uuid, text) to authenticated, service_role;
grant execute on function clinica.pode(text, text) to authenticated, service_role;
