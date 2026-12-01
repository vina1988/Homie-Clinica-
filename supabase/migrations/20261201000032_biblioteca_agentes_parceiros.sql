-- Etapas 2 e 3 do modelo híbrido:
-- biblioteca versionada (conteúdo que os agentes podem usar), registro de agentes com histórico de instruções,
-- parceiros e encaminhamentos, benefícios do paciente e a fila do dia da enfermagem (copiloto).

-- ---------- Biblioteca: cada linha é uma versão; o agente só usa a versão aprovada mais recente de cada chave ----------
create table if not exists clinica.biblioteca (
  id uuid primary key default gen_random_uuid(),
  chave text not null,
  versao int not null default 1,
  pilar text not null check (pilar in ('alimentacao', 'movimento', 'bem_estar', 'sono', 'tratamento_geral')),
  titulo text not null,
  conteudo text not null,
  tags text[] not null default '{}',
  referencia text,
  status text not null default 'rascunho' check (status in ('rascunho', 'aprovado', 'arquivado')),
  criado_por uuid references clinica.profissionais(id),
  aprovado_por uuid references clinica.profissionais(id),
  aprovado_em timestamptz,
  created_at timestamptz not null default now(),
  unique (chave, versao)
);
create index if not exists biblioteca_aprovado_idx on clinica.biblioteca (pilar) where status = 'aprovado';
-- no máximo uma versão aprovada por chave
create unique index if not exists biblioteca_uma_aprovada on clinica.biblioteca (chave) where status = 'aprovado';
alter table clinica.biblioteca enable row level security;

insert into clinica.biblioteca (chave, pilar, titulo, conteudo, tags, referencia) values
  ('alim_enjoo', 'alimentacao', 'Enjoo no começo do tratamento', 'O enjoo é comum nas primeiras semanas e costuma melhorar. Ajuda: comer porções menores, mais vezes ao dia; comer devagar e parar ao primeiro sinal de saciedade; evitar frituras e comidas muito gordurosas; beber água em pequenos goles ao longo do dia. Se os vômitos não pararem ou você não conseguir beber líquidos, fale com a equipe na hora ou procure o pronto-socorro.', '{enjoo,nausea,vomito}', 'A revisar pelo diretor técnico: diretriz ABESO 2026; bula dos agonistas de GLP-1'),
  ('alim_proteina', 'alimentacao', 'Proteína em todas as refeições', 'Com menos fome, é importante garantir proteína para preservar a massa muscular. Inclua uma fonte de proteína em cada refeição (ovos, frango, peixe, carnes magras, feijão, lentilha, grão-de-bico, iogurte, queijos) e comece a refeição por ela. Junto com o treino de força, isso ajuda a perder gordura e não músculo.', '{proteina,musculo,massa magra}', 'A revisar: diretriz ABESO 2026'),
  ('alim_hidratacao', 'alimentacao', 'Hidratação', 'O remédio pode diminuir a sede. Beba água ao longo do dia, mesmo sem sede; uma referência prática é a urina clara. Aumente nos dias quentes, com exercício, enjoo ou diarreia. Sinais como tontura, boca muito seca ou urina escura e pouca merecem contato com a equipe.', '{agua,hidratacao,sede}', 'A revisar: diretriz ABESO 2026'),
  ('alim_intestino', 'alimentacao', 'Intestino preso', 'Para ajudar o intestino: aumente as fibras aos poucos (verduras, legumes, frutas com casca, aveia, feijões), beba mais água e mantenha o corpo em movimento. Se ficar mais de 3 dias sem evacuar com dor ou barriga inchada, avise a equipe.', '{constipacao,intestino preso,fibra}', 'A revisar: diretriz ABESO 2026; Guia Alimentar para a População Brasileira'),
  ('alim_saciedade', 'alimentacao', 'Saciedade rápida', 'É normal sentir-se satisfeito(a) com menos comida. Use pratos menores, sirva porções pequenas, coma sem pressa e em ambiente calmo. Não precisa terminar o prato. Priorize primeiro a proteína e os vegetais.', '{saciedade,porcao,fome}', 'A revisar: diretriz ABESO 2026'),
  ('alim_nao_pular', 'alimentacao', 'Não ficar muitas horas sem comer', 'Mesmo com pouca fome, evite passar muitas horas sem comer: isso pode causar tontura, fraqueza e perda de músculo. Faça pelo menos três refeições pequenas por dia, com proteína. Perder peso rápido demais não é o objetivo do tratamento.', '{jejum,pular refeicao,fraqueza}', 'A revisar: diretriz ABESO 2026'),
  ('alim_alcool', 'alimentacao', 'Bebida alcoólica', 'O álcool pode piorar o enjoo, atrapalhar a perda de peso e, em quem usa insulina ou alguns remédios para diabetes, aumentar o risco de glicose baixa. O ideal é evitar ou reduzir bastante. Se tiver dúvida sobre o seu caso, a equipe médica orienta.', '{alcool,bebida,cerveja,vinho}', 'A revisar: bula dos agonistas de GLP-1; diretriz ABESO 2026'),
  ('alim_comida_de_verdade', 'alimentacao', 'Base da alimentação', 'Monte as refeições com comida de verdade: arroz e feijão, legumes, verduras, frutas, ovos, carnes, peixes, leite e iogurte. Diminua ultraprocessados (salgadinhos, biscoitos recheados, embutidos) e bebidas açucaradas, inclusive sucos de caixinha e refrigerantes.', '{ultraprocessado,refrigerante,doce,alimentacao saudavel}', 'A revisar: Guia Alimentar para a População Brasileira (Ministério da Saúde)')
on conflict (chave, versao) do nothing;

-- ---------- Agentes: versão atual + histórico de instruções ----------
create table if not exists clinica.agentes (
  id text primary key,
  nome text not null,
  pilar text not null,
  versao text not null,
  instrucoes text not null,
  categoria_saida text not null references clinica.ia_politica(categoria),
  status text not null default 'piloto' check (status in ('ativo', 'piloto', 'desligado')),
  aprovado_por uuid references clinica.profissionais(id),
  aprovado_em timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists clinica.agentes_versoes (
  id uuid primary key default gen_random_uuid(),
  agente_id text not null references clinica.agentes(id) on delete cascade,
  versao text not null,
  instrucoes text not null,
  autor uuid references clinica.profissionais(id),
  created_at timestamptz not null default now(),
  unique (agente_id, versao)
);
alter table clinica.agentes enable row level security;
alter table clinica.agentes_versoes enable row level security;

insert into clinica.agentes (id, nome, pilar, versao, instrucoes, categoria_saida, status) values
  ('alimentacao', 'Assistente de alimentação', 'alimentacao', 'alimentacao-2026.12.01',
   'Você é o assistente de alimentação da equipe, um assistente de inteligência artificial (não é nutricionista nem médico).
Responda dúvidas sobre hábitos alimentares de pacientes em tratamento para obesidade com agonistas de GLP-1, usando SOMENTE os conteúdos aprovados fornecidos.
Regras:
- Não prescreva dieta individual, cardápio com quantidades ou calorias: isso é atividade do nutricionista. Se a pessoa pedir isso, marque precisa_profissional e sugira o encaminhamento.
- Não fale de dose, troca ou suspensão de remédio, diagnóstico ou exames. Se a pergunta for sobre isso, marque fora_escopo.
- Se nenhum conteúdo aprovado responder à pergunta, marque fora_escopo. Não invente.
- Escreva em português do Brasil, frases curtas, tom acolhedor, no máximo 5 frases, sem julgamento sobre peso ou corpo.
- Termine com: "Se quiser falar com alguém da equipe, é só responder equipe."',
   'orientacao_habito', 'piloto')
on conflict (id) do nothing;
insert into clinica.agentes_versoes (agente_id, versao, instrucoes)
select id, versao, instrucoes from clinica.agentes where id = 'alimentacao'
on conflict (agente_id, versao) do nothing;

insert into clinica.ia_sistemas (id, nome, finalidade, modelo, risco, supervisao, fala_com_paciente, status, observacoes) values
  ('agente_alimentacao', 'Assistente de alimentação', 'Orientação geral de hábitos alimentares a partir da biblioteca aprovada; sem prescrição dietética individual', 'claude-haiku-5-5', 'medio', 'Toda resposta fica travada até validação (categoria orientacao_habito); usa só conteúdos aprovados; pedidos de plano individual viram encaminhamento', true, 'piloto', 'Lei 8.234/1991: prescrição dietética é do nutricionista')
on conflict (id) do nothing;

-- ---------- Parceiros e encaminhamentos ----------
create table if not exists clinica.parceiros (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  areas text[] not null,
  modalidade text not null check (modalidade in ('beneficio_corporativo', 'contratacao_direta', 'plano_saude', 'rede_propria')),
  situacao text not null default 'em_negociacao' check (situacao in ('em_negociacao', 'ativo', 'inativo')),
  como_encaminhar text,
  url text,
  observacoes text,
  created_at timestamptz not null default now()
);
alter table clinica.parceiros enable row level security;
insert into clinica.parceiros (nome, areas, modalidade, situacao, como_encaminhar, url, observacoes) values
  ('TelaVita', '{psicologia}', 'contratacao_direta', 'em_negociacao', 'A definir no contrato (sessões por pacote ou por sessão)', null, 'Terapia online; clientes principais são empresas e operadoras'),
  ('Wellhub', '{exercicio,psicologia,nutricao}', 'beneficio_corporativo', 'em_negociacao', 'Paciente usa o benefício da própria empresa (apps de terapia e nutrição, academias)', 'https://wellhub.com/pt-br', 'Só para quem já tem o benefício pelo empregador'),
  ('TotalPass', '{exercicio,psicologia,nutricao}', 'beneficio_corporativo', 'em_negociacao', 'Paciente usa o benefício da própria empresa (Total Fit, Total Mind, Total Nutri)', null, 'Só para quem já tem o benefício pelo empregador')
on conflict (nome) do nothing;

create table if not exists clinica.encaminhamentos (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  parceiro_id uuid references clinica.parceiros(id),
  area text not null check (area in ('psicologia', 'nutricao', 'exercicio')),
  motivo text not null,
  status text not null default 'proposto' check (status in ('proposto', 'aceito', 'recusado', 'em_atendimento', 'concluido', 'cancelado')),
  criado_por uuid references clinica.profissionais(id),
  consentimento_id uuid references clinica.consentimentos(id),
  retorno text,
  retorno_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists encaminhamentos_paciente_idx on clinica.encaminhamentos (paciente_id, created_at desc);
alter table clinica.encaminhamentos enable row level security;

create table if not exists clinica.paciente_beneficios (
  paciente_id uuid primary key references clinica.pacientes(id) on delete cascade,
  wellhub boolean, totalpass boolean, plano_terapia boolean, plano_nutricao boolean,
  outro text,
  informado_em timestamptz not null default now(),
  informado_por uuid references clinica.profissionais(id)
);
alter table clinica.paciente_beneficios enable row level security;

-- ---------- Fila do dia da enfermagem (copiloto): pacientes ativos com sinais de risco ----------
create or replace view clinica.v_enfermagem_fila with (security_invoker = true) as
with base as (
  select p.id as paciente_id, p.nome, right(p.wa_id, 4) as wa_final, p.teste, p.etapa, p.data_inicio_tratamento,
    (select max(case t.prioridade when 'urgente' then 4 when 'alta' then 3 when 'normal' then 2 else 1 end) from clinica.tarefas t where t.paciente_id = p.id and t.status in ('aberta', 'em_andamento')) as tarefa_max,
    (select count(*) from clinica.tarefas t where t.paciente_id = p.id and t.status in ('aberta', 'em_andamento')) as tarefas_abertas,
    (select max(case e.gravidade when 'sinal_alerta' then 4 when 'grave' then 3 when 'moderado' then 2 else 1 end) from clinica.eventos_adversos e where e.paciente_id = p.id and e.created_at > now() - interval '14 days') as ea_max,
    (select max(s.respondido_em) from clinica.seguimentos s where s.paciente_id = p.id and s.status = 'respondido') as ultimo_checkin,
    (select m.valor from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'humor' order by m.medido_em desc limit 1) as humor,
    (select m.valor from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'peso' order by m.medido_em asc limit 1) as peso_inicial,
    (select m.valor from clinica.medidas m where m.paciente_id = p.id and m.tipo = 'peso' order by m.medido_em desc limit 1) as peso_atual,
    (select count(*) from clinica.seguimentos s where s.paciente_id = p.id and s.status = 'sem_resposta' and s.enviado_em > now() - interval '21 days') as sem_resposta_21d,
    (select count(*) from clinica.ia_saidas i where i.paciente_id = p.id and i.status = 'pendente') as ia_pendentes
  from clinica.pacientes p
  where p.etapa in ('em_tratamento', 'manutencao', 'aguardando_medico')
)
select b.*,
  case when b.peso_inicial > 0 and b.peso_atual is not null then round(((b.peso_inicial - b.peso_atual) / b.peso_inicial) * 100, 1) end as perda_pct,
  (coalesce(b.tarefa_max, 0) * 15 + coalesce(b.ea_max, 0) * 12
   + case when b.ultimo_checkin is null or b.ultimo_checkin < now() - interval '10 days' then 15 else 0 end
   + case when b.humor is not null and b.humor <= 4 then 15 else 0 end
   + b.sem_resposta_21d * 8 + least(b.ia_pendentes, 3) * 3) as risco
from base b;

revoke all on clinica.biblioteca, clinica.agentes, clinica.agentes_versoes, clinica.parceiros, clinica.encaminhamentos, clinica.paciente_beneficios, clinica.v_enfermagem_fila from anon, authenticated;
grant all on clinica.biblioteca, clinica.agentes, clinica.agentes_versoes, clinica.parceiros, clinica.encaminhamentos, clinica.paciente_beneficios to service_role;
grant select on clinica.v_enfermagem_fila to service_role;
