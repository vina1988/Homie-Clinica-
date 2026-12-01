-- Governança de IA (Etapa 1 do modelo híbrido; Res. CFM 2.454/2026)
-- 1) ia_politica: o que a IA pode enviar direto e o que fica travado até validação humana, por categoria.
-- 2) ia_saidas: cada mensagem proposta pela IA, com versão, validação (aprovada/editada/recusada) e envio.
-- 3) ia_sistemas: inventário dos sistemas de IA com classificação de risco (governança institucional).
-- 4) tarefas: novo tipo validacao_ia (fila vencendo o prazo) e saude_mental (sinais de risco alimentar/emocional).

create table if not exists clinica.ia_politica (
  categoria text primary key,
  descricao text not null,
  modo text not null check (modo in ('direto', 'validacao', 'humano')),
  nunca_libera boolean not null default false,
  prazo_horas numeric not null default 4,
  quem_valida text not null default 'enfermagem',
  criterio_liberacao text,
  updated_by uuid references clinica.profissionais(id),
  updated_at timestamptz not null default now(),
  -- categorias que nunca liberam não podem ficar em modo direto
  constraint ia_politica_nunca_direto check (not (nunca_libera and modo = 'direto'))
);

insert into clinica.ia_politica (categoria, descricao, modo, nunca_libera, prazo_horas, quem_valida, criterio_liberacao) values
  ('conteudo_biblioteca', 'Texto da biblioteca/FAQ aprovada pela direção técnica, enviado sem alteração', 'direto', false, 0, 'ninguém por mensagem (amostragem semanal)', 'Já aprovado na biblioteca'),
  ('resposta_servico', 'Resposta redigida pela IA sobre o serviço (cadastro, funcionamento, prazos), a partir da FAQ', 'validacao', false, 4, 'enfermagem', '300 revisadas, 95% aprovadas sem edição, nenhum evento de segurança, aprovação da Comissão de IA'),
  ('orientacao_habito', 'Orientação individual de hábito (alimentação, movimento, sono, bem-estar)', 'validacao', false, 4, 'enfermagem', '300 revisadas, 95% aprovadas sem edição, nenhum evento de segurança, aprovação da Comissão de IA'),
  ('sintoma_efeito', 'Resposta a sintoma ou efeito adverso', 'validacao', false, 2, 'enfermagem; médico nos moderados e graves', 'Só sintomas leves com roteiro fechado, depois de 500 casos revisados'),
  ('encaminhamento_parceiro', 'Encaminhamento a parceiro (psicologia, nutrição, exercício)', 'validacao', false, 8, 'médico ou enfermagem', '100 casos revisados'),
  ('conduta_medica', 'Qualquer coisa ligada a dose, diagnóstico, elegibilidade ou conduta médica', 'validacao', true, 4, 'médico', 'Nunca libera'),
  ('risco_emocional_alimentar', 'Mensagem ligada a risco emocional ou alimentar', 'humano', true, 1, 'médico, enfermagem ou psicólogo do parceiro', 'Nunca libera: vai direto para humano')
on conflict (categoria) do nothing;

create table if not exists clinica.ia_saidas (
  id uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  conversa_id uuid references clinica.conversas(id) on delete set null,
  agente text not null,
  versao_agente text not null,
  categoria text not null references clinica.ia_politica(categoria),
  modelo text,
  entrada text,
  proposta text not null,
  final text,
  status text not null default 'pendente' check (status in ('pendente', 'aprovada', 'editada', 'recusada', 'direta', 'expirada')),
  motivo_recusa text,
  validado_por uuid references clinica.profissionais(id),
  validado_em timestamptz,
  prazo_ate timestamptz,
  enviado_em timestamptz,
  envio_erro text,
  wa_message_id text,
  created_at timestamptz not null default now()
);
create index if not exists ia_saidas_pendentes_idx on clinica.ia_saidas (prazo_ate) where status = 'pendente';
create index if not exists ia_saidas_paciente_idx on clinica.ia_saidas (paciente_id, created_at desc);
alter table clinica.ia_saidas enable row level security;
alter table clinica.ia_politica enable row level security;

create table if not exists clinica.ia_sistemas (
  id text primary key,
  nome text not null,
  finalidade text not null,
  modelo text,
  risco text not null check (risco in ('baixo', 'medio', 'alto', 'inaceitavel')),
  supervisao text not null,
  fala_com_paciente boolean not null default false,
  responsavel text not null default 'Diretor técnico',
  status text not null default 'ativo' check (status in ('ativo', 'piloto', 'desligado')),
  revisado_em date not null default current_date,
  observacoes text
);
alter table clinica.ia_sistemas enable row level security;
insert into clinica.ia_sistemas (id, nome, finalidade, modelo, risco, supervisao, fala_com_paciente, status, observacoes) values
  ('classificador_whatsapp', 'Classificador de mensagens do WhatsApp', 'Classifica a intenção da mensagem e propõe resposta sobre o serviço a partir da FAQ aprovada', 'claude-haiku-5-5', 'medio', 'Resposta redigida fica travada até validação (categoria resposta_servico); sinais de alerta são detectados antes, por regra', true, 'ativo', 'Não responde dúvida clínica individual'),
  ('interpretador_questionario', 'Interpretador de respostas livres dos questionários', 'Converte resposta livre em valor estruturado (ex.: "uns 90 quilos" → 90)', 'claude-haiku-5-5', 'baixo', 'Só aceita com confiança ≥ 0,7; fora disso repete a pergunta. Valores ficam visíveis ao médico', false, 'ativo', null),
  ('parecer_seguimento', 'Parecer de apoio ao médico no seguimento', 'Resume o seguimento e sugere pontos de atenção para o médico', 'claude-sonnet-5-5', 'alto', 'Copiloto: o médico decide; uso registrado no prontuário', false, 'ativo', 'Nunca comunicado ao paciente sem o médico'),
  ('plano_paciente', 'Redação do plano do paciente', 'Redige o plano de estilo de vida a partir das metas definidas pela equipe', 'claude-sonnet-5-5', 'medio', 'Plano revisado pela equipe antes de publicar', true, 'ativo', null),
  ('leitor_exames', 'Leitura de laudos enviados', 'Extrai valores de exames enviados por foto ou PDF', 'claude-sonnet-5-5', 'medio', 'Valores conferidos pelo médico na ficha', false, 'ativo', null),
  ('detector_risco', 'Detector de risco em mensagens', 'Regras determinísticas (sem IA generativa) para urgência clínica, ideação suicida e sinais de transtorno alimentar', null, 'alto', 'Escalona para humano na hora; falso positivo é preferível a falso negativo', true, 'ativo', 'Regras revisadas pela Comissão de IA')
on conflict (id) do nothing;

alter table clinica.tarefas drop constraint if exists tarefas_tipo_check;
alter table clinica.tarefas add constraint tarefas_tipo_check check (tipo = any (array[
  'revisao_assincrona', 'teleconsulta', 'urgencia', 'evento_adverso', 'retorno', 'renovacao_receita', 'presencial',
  'escalonamento_conversa', 'nutricao', 'psicologia', 'educacao_fisica', 'validacao_ia', 'saude_mental']));

-- Recusa ao uso de IA (Res. CFM 2.454/2026: respeitar a recusa informada): a conversa segue só com humanos.
alter table clinica.conversas add column if not exists sem_ia boolean not null default false;

create or replace view clinica.v_ia_fila with (security_invoker = true) as
select s.id, s.paciente_id, p.nome, right(p.wa_id, 4) as wa_final, p.teste, s.agente, s.versao_agente, s.categoria,
       pol.descricao as categoria_descricao, pol.quem_valida, s.entrada, s.proposta, s.status, s.prazo_ate,
       (s.prazo_ate < now()) as vencida, s.created_at,
       c.ultima_entrada_em, (c.ultima_entrada_em > now() - interval '23 hours 30 minutes') as dentro_janela
from clinica.ia_saidas s
join clinica.pacientes p on p.id = s.paciente_id
join clinica.ia_politica pol on pol.categoria = s.categoria
left join clinica.conversas c on c.id = s.conversa_id
where s.status = 'pendente';

revoke all on clinica.ia_politica, clinica.ia_saidas, clinica.ia_sistemas, clinica.v_ia_fila from anon, authenticated;
grant all on clinica.ia_politica, clinica.ia_saidas, clinica.ia_sistemas to service_role;
grant select on clinica.v_ia_fila to service_role;
