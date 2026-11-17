-- Bolt Med Brasil · Jornada clínica · schema v0.1 (17/11/2026)
-- Dados de saúde: LGPD art. 11. Prontuário: Res. CFM 1.821/2007 (guarda). Telessaúde: Lei 14.510/2022.
-- IA auditável: Res. CFM 2.454/2026.

create extension if not exists pgcrypto;

create schema if not exists clinica;

-- ---------- Tipos ----------
create type clinica.papel as enum ('medico','diretor_tecnico','nutricionista','psicologo','educador_fisico','enfermagem','suporte');
create type clinica.etapa as enum ('novo','consentimento','triagem','aguardando_medico','consulta_agendada','nao_elegivel','bloqueado','em_tratamento','manutencao','pausado','encerrado');
create type clinica.rota as enum ('urgencia','bloqueado','nao_elegivel','consulta_sincrona','revisao_assincrona','seguimento_automatico');
create type clinica.prioridade as enum ('urgente','alta','normal','baixa');
create type clinica.dominio as enum ('medico','nutricional','mental','fisico');
create type clinica.modalidade as enum ('assincrona','video','presencial','whatsapp');
create type clinica.status_tarefa as enum ('aberta','em_andamento','concluida','cancelada');
create type clinica.status_receita as enum ('rascunho','assinada','enviada_farmacia','dispensada','cancelada');
create type clinica.gravidade as enum ('leve','moderado','grave','sinal_alerta');
create type clinica.autor as enum ('paciente','ia','sistema','profissional');
create type clinica.tipo_consentimento as enum ('lgpd_dados_saude','telessaude','uso_ia','comunicacao_whatsapp','pesquisa_dados_anonimizados');

-- ---------- Pessoas ----------
create table clinica.profissionais (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  nome text not null,
  papel clinica.papel not null,
  conselho text,          -- CRM, CRN, CRP, CREF
  registro text,
  uf char(2),
  rqe text,
  ativo boolean not null default true,
  max_horas_semana int default 24,
  created_at timestamptz not null default now()
);

create table clinica.pacientes (
  id uuid primary key default gen_random_uuid(),
  wa_id text unique not null,            -- telefone E.164 sem '+', vindo do WhatsApp
  nome text,
  data_nascimento date,
  sexo char(1) check (sexo in ('F','M')),
  cpf text,                               -- necessário para receita e programas de laboratório; acesso restrito
  email text,
  uf char(2),
  cidade text,
  etapa clinica.etapa not null default 'novo',
  medico_responsavel uuid references clinica.profissionais(id),
  data_inicio_tratamento date,
  ultima_presencial_em date,
  presencial_indicada boolean not null default false, -- indicação do médico (Lei 14.510/2022, art. 26-C) ou pedido do paciente (art. 26-A, III)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table clinica.consentimentos (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  tipo clinica.tipo_consentimento not null,
  versao_termo text not null,
  aceito boolean not null,
  canal text not null default 'whatsapp',
  evidencia jsonb not null default '{}'::jsonb, -- wa_message_id, texto exibido, timestamp
  created_at timestamptz not null default now()
);
create index on clinica.consentimentos (paciente_id, tipo, created_at desc);

-- ---------- Conversa (WhatsApp) ----------
create table clinica.conversas (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null unique references clinica.pacientes(id) on delete cascade,
  estado text not null default 'inicio',      -- máquina de estados do webhook
  contexto jsonb not null default '{}'::jsonb, -- questionário em curso, índice, respostas parciais
  modo text not null default 'ia' check (modo in ('ia','humano','hibrido')),
  profissional_atribuido uuid references clinica.profissionais(id),
  ultima_entrada_em timestamptz,               -- janela de 24 h da Meta
  updated_at timestamptz not null default now()
);

create table clinica.mensagens (
  id uuid primary key default gen_random_uuid(),
  conversa_id uuid not null references clinica.conversas(id) on delete cascade,
  direcao text not null check (direcao in ('entrada','saida')),
  autor clinica.autor not null,
  profissional_id uuid references clinica.profissionais(id),
  wa_message_id text unique,
  tipo text not null default 'text',
  conteudo text,
  payload jsonb,
  status_entrega text,
  created_at timestamptz not null default now()
);
create index on clinica.mensagens (conversa_id, created_at);

-- ---------- Questionários ----------
create table clinica.questionarios (
  id text not null,
  versao int not null,
  dominio clinica.dominio not null,
  titulo text not null,
  definicao jsonb not null,
  ativo boolean not null default true,
  primary key (id, versao)
);

create table clinica.respostas_questionario (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  questionario_id text not null,
  questionario_versao int not null,
  respostas jsonb not null default '{}'::jsonb,
  escores jsonb,
  status text not null default 'em_andamento' check (status in ('em_andamento','concluido','abandonado')),
  iniciado_em timestamptz not null default now(),
  concluido_em timestamptz,
  foreign key (questionario_id, questionario_versao) references clinica.questionarios(id, versao)
);
create index on clinica.respostas_questionario (paciente_id, iniciado_em desc);

-- ---------- Avaliação (saída do motor de regras) ----------
create table clinica.avaliacoes (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  resposta_id uuid references clinica.respostas_questionario(id),
  tipo text not null check (tipo in ('inicial','retorno','manutencao')),
  versao_protocolo text not null,
  imc numeric(5,1),
  rota clinica.rota not null,
  prioridade clinica.prioridade not null,
  nos jsonb not null,           -- N0..N8
  flags jsonb not null default '[]'::jsonb,
  escores jsonb,
  cenarios text[],
  sugestao_para_medico jsonb,    -- apoio, nunca decisão (CFM 2.454/2026)
  plano_multidisciplinar jsonb,
  revisada_por uuid references clinica.profissionais(id),
  revisada_em timestamptz,
  decisao_medica text check (decisao_medica in ('concorda','discorda','parcial')),
  justificativa_divergencia text,
  created_at timestamptz not null default now()
);
create index on clinica.avaliacoes (paciente_id, created_at desc);

-- ---------- Fila de trabalho clínico ----------
create table clinica.tarefas (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  avaliacao_id uuid references clinica.avaliacoes(id),
  tipo text not null check (tipo in ('revisao_assincrona','teleconsulta','urgencia','evento_adverso','retorno','renovacao_receita','presencial','escalonamento_conversa','nutricao','psicologia','educacao_fisica')),
  dominio clinica.dominio not null default 'medico',
  prioridade clinica.prioridade not null default 'normal',
  sla_ate timestamptz,
  status clinica.status_tarefa not null default 'aberta',
  atribuida_a uuid references clinica.profissionais(id),
  descricao text,
  resolucao jsonb,
  created_at timestamptz not null default now(),
  concluida_em timestamptz
);
create index on clinica.tarefas (status, prioridade, sla_ate);

-- ---------- Prontuário ----------
create table clinica.atendimentos (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  profissional_id uuid not null references clinica.profissionais(id),
  tarefa_id uuid references clinica.tarefas(id),
  modalidade clinica.modalidade not null,
  dominio clinica.dominio not null default 'medico',
  agendado_para timestamptz,
  inicio timestamptz,
  fim timestamptz,
  sala_url text,
  sala_provedor text,
  anamnese text,
  exame_fisico text,
  hipoteses text,
  cid10 text[],
  conduta text,
  orientacoes text,
  proximo_retorno date,
  assinado_em timestamptz,      -- após assinar, imutável (trigger)
  created_at timestamptz not null default now()
);
create index on clinica.atendimentos (paciente_id, created_at desc);

create table clinica.receitas (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  atendimento_id uuid not null references clinica.atendimentos(id),
  profissional_id uuid not null references clinica.profissionais(id),
  farmaco text not null check (farmaco in ('semaglutida_2_4','tirzepatida','liraglutida_3')), -- v1: só indicação em bula para obesidade
  apresentacao text,
  esquema jsonb not null,        -- degraus, semanas, orientações
  validade_dias int not null default 90,
  status clinica.status_receita not null default 'rascunho',
  plataforma_externa text,       -- Memed, Nexodata etc. (assinatura ICP-Brasil e SNCR)
  plataforma_externa_id text,
  farmacia_parceira text,
  assinada_em timestamptz,
  created_at timestamptz not null default now()
);

create table clinica.medidas (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  tipo text not null check (tipo in ('peso','cintura','pa_sistolica','pa_diastolica','fc','glicemia','humor')),
  valor numeric not null,
  unidade text,
  fonte text not null default 'autoinformado' check (fonte in ('autoinformado','dispositivo','consulta')),
  medido_em timestamptz not null default now()
);
create index on clinica.medidas (paciente_id, tipo, medido_em desc);

create table clinica.exames (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  exame text not null,
  valor numeric,
  unidade text,
  data_coleta date,
  arquivo_path text,
  created_at timestamptz not null default now()
);

create table clinica.doses (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  receita_id uuid references clinica.receitas(id),
  dose_mg numeric not null,
  aplicada_em timestamptz not null default now(),
  fonte text default 'autoinformado'
);

create table clinica.eventos_adversos (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  codigo text not null,
  descricao text,
  gravidade clinica.gravidade not null,
  conduta text,
  avaliado_por uuid references clinica.profissionais(id),
  notificar_vigimed boolean not null default false,
  vigimed_protocolo text,
  notificado_em timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- Cuidado multidisciplinar (OMS C3; ABESO R1–R3) ----------
create table clinica.planos_cuidado (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  dominio clinica.dominio not null,
  metas jsonb not null default '[]'::jsonb,
  acoes jsonb not null default '[]'::jsonb,
  responsavel_id uuid references clinica.profissionais(id),
  status text not null default 'ativo' check (status in ('ativo','concluido','suspenso')),
  revisar_em date,
  referencias text[],
  created_at timestamptz not null default now()
);

create table clinica.seguimentos (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  tipo text not null check (tipo in ('checkin_semanal','retorno_medico','presencial','renovacao_receita','conteudo_educativo','reengajamento','nutricao','psicologia','educacao_fisica')),
  agendado_para timestamptz not null,
  template_wa text,
  questionario_id text,
  status text not null default 'agendado' check (status in ('agendado','enviado','respondido','sem_resposta','cancelado')),
  enviado_em timestamptz,
  respondido_em timestamptz,
  tentativas int not null default 0
);
create index on clinica.seguimentos (status, agendado_para);

create table clinica.engajamento (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  evento text not null,
  pontos int not null default 0,
  metadata jsonb,
  created_at timestamptz not null default now()
);

-- ---------- IA auditável (CFM 2.454/2026) ----------
create table clinica.interacoes_ia (
  id uuid primary key default gen_random_uuid(),
  conversa_id uuid references clinica.conversas(id) on delete cascade,
  finalidade text not null check (finalidade in ('interpretar_resposta','classificar_intencao','responder_faq','resumir_para_medico')),
  modelo text not null,
  entrada text,
  saida jsonb,
  bandeiras text[],
  revisado_por uuid references clinica.profissionais(id),
  created_at timestamptz not null default now()
);

-- ---------- Referências do protocolo e trilha de auditoria ----------
create table clinica.referencias_protocolo (
  codigo text primary key,        -- 'OMS C3', 'B7', 'ABESO R28', 'CFM 2.314/2022'
  fonte text not null,
  titulo text not null,
  classe text,
  nivel text,
  descricao text,
  implementacao text,              -- onde o sistema atende
  status text not null default 'implementado' check (status in ('implementado','parcial','pendente','fora_escopo_v1'))
);

create table clinica.auditoria (
  id bigint generated always as identity primary key,
  ator uuid,
  acao text not null,
  tabela text not null,
  registro_id uuid,
  dados jsonb,
  created_at timestamptz not null default now()
);

-- ---------- Regras de integridade ----------
create or replace function clinica.tg_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
create trigger pacientes_upd before update on clinica.pacientes for each row execute function clinica.tg_updated_at();
create trigger conversas_upd before update on clinica.conversas for each row execute function clinica.tg_updated_at();

-- Receita só é assinada por médico ativo, com consentimento de telemedicina e LGPD registrados
create or replace function clinica.tg_receita_valida() returns trigger language plpgsql security definer set search_path = clinica, public as $$
declare v_papel clinica.papel; v_ativo boolean;
begin
  select papel, ativo into v_papel, v_ativo from clinica.profissionais where id = new.profissional_id;
  if v_papel is null or v_papel not in ('medico','diretor_tecnico') or not v_ativo then
    raise exception 'Somente médico ativo pode emitir receita';
  end if;
  if new.status in ('assinada','enviada_farmacia') then
    if not exists (select 1 from clinica.consentimentos c where c.paciente_id = new.paciente_id and c.tipo = 'telessaude' and c.aceito)
       or not exists (select 1 from clinica.consentimentos c where c.paciente_id = new.paciente_id and c.tipo = 'lgpd_dados_saude' and c.aceito) then
      raise exception 'Consentimentos de telessaúde (Lei 14.510/2022) e LGPD são obrigatórios antes da receita';
    end if;
    if new.assinada_em is null then new.assinada_em = now(); end if;
  end if;
  return new;
end $$;
create trigger receitas_valida before insert or update on clinica.receitas for each row execute function clinica.tg_receita_valida();

-- Atendimento assinado é imutável
create or replace function clinica.tg_atendimento_imutavel() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.assinado_em is not null then raise exception 'Atendimento assinado não pode ser alterado; registre um adendo'; end if;
  return new;
end $$;
create trigger atendimentos_imutavel before update on clinica.atendimentos for each row execute function clinica.tg_atendimento_imutavel();

-- Auditoria genérica
create or replace function clinica.tg_auditoria() returns trigger language plpgsql security definer set search_path = clinica, public as $$
declare r jsonb;
begin
  r := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  insert into clinica.auditoria (ator, acao, tabela, registro_id, dados) values (auth.uid(), tg_op, tg_table_name, (r->>'id')::uuid, r);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger aud_receitas after insert or update or delete on clinica.receitas for each row execute function clinica.tg_auditoria();
create trigger aud_atendimentos after insert or update or delete on clinica.atendimentos for each row execute function clinica.tg_auditoria();
create trigger aud_avaliacoes after update on clinica.avaliacoes for each row execute function clinica.tg_auditoria();
create trigger aud_eventos after insert or update on clinica.eventos_adversos for each row execute function clinica.tg_auditoria();
create trigger aud_consent after insert on clinica.consentimentos for each row execute function clinica.tg_auditoria();
