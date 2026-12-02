-- Encaminhamento a especialista (parceiro ou rede do paciente), com carta redigida por IA, revisada e assinada pelo médico,
-- enviada ao paciente e acompanhada até a contra-referência.
alter table clinica.encaminhamentos drop constraint if exists encaminhamentos_area_check;
alter table clinica.encaminhamentos add constraint encaminhamentos_area_check check (area in (
  'psicologia', 'nutricao', 'exercicio', 'endocrinologia', 'cardiologia', 'psiquiatria', 'ginecologia_obstetricia', 'oftalmologia',
  'gastroenterologia', 'hepatologia', 'nefrologia', 'cirurgia_bariatrica', 'sono', 'ortopedia', 'outra'));
alter table clinica.encaminhamentos drop constraint if exists encaminhamentos_status_check;
alter table clinica.encaminhamentos add constraint encaminhamentos_status_check check (status in (
  'rascunho', 'emitido', 'enviado', 'agendado', 'atendido', 'contra_referencia',
  'proposto', 'aceito', 'recusado', 'em_atendimento', 'concluido', 'cancelado'));
alter table clinica.encaminhamentos
  add column if not exists especialidade_outra text,
  add column if not exists destino_tipo text not null default 'parceiro' check (destino_tipo in ('parceiro', 'rede_paciente', 'sus', 'outro')),
  add column if not exists destino_nome text,
  add column if not exists urgencia text not null default 'rotina' check (urgencia in ('rotina', 'prioritario', 'urgente')),
  add column if not exists pergunta text,
  add column if not exists carta text,
  add column if not exists carta_ia boolean not null default false,
  add column if not exists cid10 text[],
  add column if not exists pdf_caminho text,
  add column if not exists pdf_sha256 text,
  add column if not exists assinatura jsonb,
  add column if not exists emitido_em timestamptz,
  add column if not exists enviado_paciente_em timestamptz,
  add column if not exists agendado_para date,
  add column if not exists contra_referencia_arquivo uuid references clinica.arquivos(id);
