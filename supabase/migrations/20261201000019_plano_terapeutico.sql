-- Plano terapêutico entregável ao paciente (medicina do estilo de vida), montado pela equipe com apoio de IA.
-- A equipe escolhe as etapas (seções) que entram; o médico ou o diretor técnico publica; o paciente abre por link no WhatsApp.
-- Biblioteca de conteúdos (vídeos e materiais) com curadoria e aprovação do diretor técnico, como as respostas prontas.

create table if not exists clinica.planos_terapeuticos (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  versao int not null default 1,
  status text not null default 'rascunho' check (status in ('rascunho','publicado','substituido','revogado')),
  secoes jsonb not null default '[]',        -- [{id, incluir, titulo, conteudo{...}, editado_por?}]
  personalizacao jsonb not null default '{}',-- texto de abertura, metas pessoais, estratégias sugeridas pela IA (revisadas)
  ia_usada boolean not null default false,
  token_publico text unique,                 -- link do paciente (aleatório, revogável)
  token_expira_em timestamptz,
  criado_por uuid references clinica.profissionais(id),
  publicado_por uuid references clinica.profissionais(id),
  publicado_em timestamptz,
  visto_em timestamptz,                      -- primeira abertura pelo paciente
  aberturas int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists planos_terapeuticos_paciente on clinica.planos_terapeuticos (paciente_id, created_at desc);
create unique index if not exists planos_terapeuticos_um_publicado on clinica.planos_terapeuticos (paciente_id) where status = 'publicado';

-- Marcações do paciente (checklist do plano), para engajamento e para a equipe ver o que ele está cumprindo
create table if not exists clinica.plano_marcacoes (
  plano_id uuid not null references clinica.planos_terapeuticos(id) on delete cascade,
  item text not null,
  feito boolean not null default true,
  marcado_em timestamptz not null default now(),
  primary key (plano_id, item)
);

create table if not exists clinica.conteudos_educativos (
  id text primary key,
  pilar text not null check (pilar in ('alimentacao','atividade_fisica','sono','estresse_saude_mental','substancias','relacoes','tratamento','obesidade')),
  titulo text not null,
  fonte text not null,                       -- instituição ou canal
  tipo text not null default 'video' check (tipo in ('video','playlist','canal','material','podcast','parceiro')),
  url text not null,
  descricao text,
  parceiro boolean not null default false,   -- parceiro comercial da Homie: identificado ao paciente
  status text not null default 'rascunho' check (status in ('rascunho','aprovado','arquivado')),
  verificado_em date,                        -- última conferência de que o link existe e o conteúdo é adequado
  aprovado_por uuid references clinica.profissionais(id),
  aprovado_em timestamptz,
  observacao text
);

alter table clinica.planos_terapeuticos enable row level security;
alter table clinica.plano_marcacoes enable row level security;
alter table clinica.conteudos_educativos enable row level security;
create policy plt_le on clinica.planos_terapeuticos for select to authenticated using (clinica.pode('ficha','ver') or clinica.pode('seguimento','ver'));
create policy plm_le on clinica.plano_marcacoes for select to authenticated using (clinica.pode('seguimento','ver'));
create policy ced_le on clinica.conteudos_educativos for select to authenticated using (clinica.meu_papel() is not null);
grant select, insert, update, delete on clinica.planos_terapeuticos, clinica.plano_marcacoes, clinica.conteudos_educativos to service_role;
grant select on clinica.planos_terapeuticos, clinica.plano_marcacoes, clinica.conteudos_educativos to authenticated;

-- Curadoria inicial (rascunho até o diretor técnico aprovar). Fontes públicas e institucionais; conferidas em 01/12/2026.
insert into clinica.conteudos_educativos (id, pilar, titulo, fonte, tipo, url, descricao, verificado_em, observacao) values
 ('ms-guia-alimentar', 'alimentacao', 'Guia Alimentar para a População Brasileira em vídeos', 'Ministério da Saúde', 'playlist',
  'https://www.youtube.com/watch?v=thUMk4coJfo&list=PLaS1ddLFkyk-ObbBv4eWkHIhc5B49a9Sw', 'Comida de verdade: grupos de alimentos, ultraprocessados e como montar refeições.', '2026-12-01', 'Playlist oficial do Ministério da Saúde citada em material da USP.'),
 ('ms-guia-atividade', 'atividade_fisica', 'Guia de Atividade Física para a População Brasileira em vídeos', 'Ministério da Saúde', 'playlist',
  'https://www.youtube.com/playlist?list=PLaS1ddLFkyk8NaAG7gcu5FUl5gQGXMHTT', 'Quanto se mexer, como começar e como encaixar atividade física na rotina.', '2026-12-01', 'Playlist oficial do Ministério da Saúde citada em material da USP.'),
 ('ms-guia-alimentar-pdf', 'alimentacao', 'Guia Alimentar (versão de bolso)', 'Ministério da Saúde', 'material',
  'https://www.gov.br/saude/pt-br/assuntos/saude-brasil/publicacoes-para-promocao-a-saude', 'Versão resumida do Guia Alimentar para consulta rápida.', '2026-12-01', null),
 ('uece-meu-nutriguia', 'alimentacao', 'Meu NutriGuia: vídeos sobre o Guia Alimentar', 'Nutrindo – UECE (Laboratório de Nutrição e Saúde Coletiva)', 'playlist',
  'https://www.youtube.com/playlist?list=PLxn_WhZgp7NIVqmtg3dn3s1J-UuTAIZBK', 'Série de 10 vídeos de um programa educativo para pessoas com obesidade.', '2026-12-01', 'Conferir se o link abre (endereço reconstruído de um PDF).'),
 ('ocrc-unicamp', 'obesidade', 'Série sobre obesidade e mitos', 'Centro de Pesquisa em Obesidade e Comorbidades (OCRC/Unicamp)', 'canal',
  'https://agencia.fapesp.br/serie-de-videos-busca-combater-mitos-sobre-obesidade-e-doencas-associadas/40426', 'Vídeos semanais sobre alimentação, atividade física e doenças associadas.', '2026-12-01', 'Link para a notícia da FAPESP; trocar pelo endereço do canal depois de conferir.'),
 ('abs-sono', 'sono', 'Associação Brasileira do Sono: orientações de higiene do sono', 'Associação Brasileira do Sono', 'material',
  'https://absono.com.br/', 'Materiais da Semana do Sono e cartilhas de higiene do sono.', null, 'Escolher a cartilha ou vídeo específico antes de aprovar.'),
 ('abeso-site', 'obesidade', 'ABESO: informação sobre obesidade para pacientes', 'ABESO', 'material',
  'https://abeso.org.br/', 'Associação científica brasileira de obesidade.', null, 'Escolher conteúdo específico para paciente antes de aprovar.'),
 ('cbmev-site', 'relacoes', 'Medicina do Estilo de Vida: os 6 pilares', 'Colégio Brasileiro de Medicina do Estilo de Vida', 'material',
  'https://cbmev.org.br/', 'Alimentação, atividade física, sono, estresse, substâncias e relações.', null, 'Escolher conteúdo específico antes de aprovar.'),
 ('cvv-188', 'estresse_saude_mental', 'CVV: apoio emocional 24 horas (ligue 188)', 'Centro de Valorização da Vida', 'material',
  'https://cvv.org.br/', 'Apoio emocional gratuito, por telefone e chat.', null, 'Recurso de segurança: sugerido em todo plano.')
on conflict (id) do nothing;
