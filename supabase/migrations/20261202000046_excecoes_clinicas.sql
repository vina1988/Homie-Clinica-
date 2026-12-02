-- Exceções clínicas com aprovação de superior (Clinical Lead / diretor técnico).
-- Quem pede não aprova (exceto o diretor técnico, registrado como autoaprovação). Toda exceção fica no log e
-- é vinculada à receita que a usou.
alter table clinica.profissionais add column if not exists aprova_excecoes boolean not null default false;

create table if not exists clinica.excecoes_clinicas (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  avaliacao_id uuid references clinica.avaliacoes(id),
  tipo text not null check (tipo in ('salvaguarda','teto_dose','fora_diretriz')),
  item text not null,                 -- código da salvaguarda, "teto_dose" ou descrição curta do desvio
  justificativa text not null check (length(justificativa) >= 60),
  mitigacao text,                     -- como o risco será controlado (ex.: exames até o 1º retorno)
  validade_ate date not null,
  status text not null default 'pendente' check (status in ('pendente','aprovada','negada','cancelada')),
  solicitado_por uuid not null references clinica.profissionais(id),
  decidido_por uuid references clinica.profissionais(id),
  decidido_em timestamptz,
  nota_decisao text,
  autoaprovada boolean not null default false,
  receita_id uuid references clinica.receitas(id),
  created_at timestamptz not null default now()
);
create index if not exists excecoes_clinicas_pac on clinica.excecoes_clinicas (paciente_id, created_at desc);
create index if not exists excecoes_clinicas_status on clinica.excecoes_clinicas (status, created_at desc);
alter table clinica.excecoes_clinicas enable row level security;

alter table clinica.receitas add column if not exists excecoes uuid[] not null default '{}';

alter table clinica.tarefas drop constraint if exists tarefas_tipo_check;
alter table clinica.tarefas add constraint tarefas_tipo_check check (tipo in ('revisao_assincrona','teleconsulta','urgencia','evento_adverso','retorno','renovacao_receita','presencial','escalonamento_conversa','nutricao','psicologia','educacao_fisica','validacao_ia','saude_mental','excecao_clinica'));
