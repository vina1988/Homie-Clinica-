-- Desvios do padrão ouro (ABESO 2026, bula, CFM 2.314/2022) registrados pela Política Homie.
alter table clinica.avaliacoes
  add column if not exists desvios jsonb not null default '[]'::jsonb,
  add column if not exists salvaguardas_bloqueantes text[] not null default '{}',
  add column if not exists politica_versao text;

-- Coorte da jornada, para o seguimento (regra de suspensão, presencial) e para o painel.
alter table clinica.pacientes
  add column if not exists faixa_flexibilizada boolean not null default false,
  add column if not exists exige_presencial_periodica boolean not null default false;

comment on column clinica.avaliacoes.desvios is 'Política Homie: onde a jornada se afasta do padrão ouro, com salvaguardas e referências.';
comment on column clinica.pacientes.faixa_flexibilizada is 'IMC 27–29,9 sem comorbidade: uso fora da bula por decisão médica individual.';
