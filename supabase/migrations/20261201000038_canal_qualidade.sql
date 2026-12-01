-- Melhoria contínua do canal WhatsApp: indicadores diários, conversas sinalizadas para revisão e backlog de melhorias.

create or replace function clinica.e_frustracao(t text) returns boolean language sql immutable as $$
  select coalesce(length(trim(t)) <= 60 and lower(trim(t)) ~ '^(\?+|!+\?*|\?+!+|como assim\??!*|n[aã]o entendi\.?!*|n[aã]o (est[aá] )?funciona(ndo)?\.?!*|travou\??!*|t[aá] travado\??|deu erro\??|erro\??!*|oi\?+|al[oô]+\??|e a[ií]\?+|e agora\?+|cad[eê]\??|ningu[eé]m (me )?responde\??!*|que\?+|h[aã]\?+)$', false)
$$;

-- Uma linha por mensagem recebida, com o que aconteceu depois (base dos indicadores)
create or replace view clinica.v_canal_entradas with (security_invoker = true) as
select e.id, e.conversa_id, e.created_at, e.conteudo,
  (select min(x.created_at) from clinica.mensagens x where x.conversa_id = e.conversa_id and x.direcao = 'saida' and x.created_at >= e.created_at) as resposta_em,
  clinica.e_frustracao(e.conteudo) as frustracao
from clinica.mensagens e
where e.direcao = 'entrada' and e.created_at > now() - interval '90 days';

create or replace view clinica.v_canal_saidas with (security_invoker = true) as
select s.id, s.conversa_id, s.created_at, s.autor, s.conteudo,
  (s.autor in ('sistema', 'ia') and s.conteudo = lag(s.conteudo) over w and s.created_at - lag(s.created_at) over w < interval '30 minutes'
    and s.conteudo !~ '^(menu|agenda|agendar|meu plano|evolução|reforço )') as repeticao
from clinica.mensagens s
where s.direcao = 'saida' and s.created_at > now() - interval '90 days'
window w as (partition by s.conversa_id order by s.created_at);

create or replace view clinica.v_canal_qualidade with (security_invoker = true) as
with dias as (select generate_series((now() at time zone 'America/Sao_Paulo')::date - 59, (now() at time zone 'America/Sao_Paulo')::date, '1 day')::date as dia),
ent as (select (created_at at time zone 'America/Sao_Paulo')::date dia, count(*) n, count(distinct conversa_id) conversas,
          count(*) filter (where resposta_em is null or resposta_em - created_at > interval '2 minutes') sem_resposta,
          count(*) filter (where frustracao) frustracao,
          percentile_cont(0.5) within group (order by extract(epoch from resposta_em - created_at)) filter (where resposta_em is not null) seg_resposta_mediana
        from clinica.v_canal_entradas group by 1),
sai as (select (created_at at time zone 'America/Sao_Paulo')::date dia, count(*) n,
          count(*) filter (where repeticao) repeticoes,
          count(*) filter (where conteudo like 'ajuda:%') ajudas,
          count(*) filter (where autor = 'profissional') humanas
        from clinica.v_canal_saidas group by 1),
tar as (select (created_at at time zone 'America/Sao_Paulo')::date dia,
          count(*) filter (where descricao like 'Falha técnica%' or descricao like 'Silêncio detectado%') falhas,
          count(*) filter (where tipo = 'escalonamento_conversa') escalonamentos
        from clinica.tarefas where created_at > now() - interval '90 days' group by 1)
select d.dia, coalesce(ent.conversas, 0) conversas, coalesce(ent.n, 0) entradas, coalesce(sai.n, 0) saidas,
  coalesce(ent.sem_resposta, 0) sem_resposta_2min, coalesce(sai.repeticoes, 0) repeticoes, coalesce(ent.frustracao, 0) frustracao,
  coalesce(sai.ajudas, 0) ajudas, coalesce(tar.falhas, 0) falhas_tecnicas, coalesce(tar.escalonamentos, 0) escalonamentos,
  coalesce(sai.humanas, 0) respostas_humanas, round(ent.seg_resposta_mediana::numeric, 1) seg_resposta_mediana
from dias d left join ent using (dia) left join sai using (dia) left join tar using (dia);

-- Conversas dos últimos 7 dias com algum sinal de experiência ruim, para revisão humana
create or replace view clinica.v_canal_sinalizadas with (security_invoker = true) as
with e as (select conversa_id, count(*) filter (where resposta_em is null or resposta_em - created_at > interval '2 minutes') sem_resposta, count(*) filter (where frustracao) frustracao
           from clinica.v_canal_entradas where created_at > now() - interval '7 days' group by 1),
s as (select conversa_id, count(*) filter (where repeticao) repeticoes, count(*) filter (where conteudo like 'ajuda:%') ajudas
      from clinica.v_canal_saidas where created_at > now() - interval '7 days' group by 1),
f as (select c.id conversa_id, count(t.id) falhas from clinica.conversas c join clinica.tarefas t on t.paciente_id = c.paciente_id
      where t.created_at > now() - interval '7 days' and (t.descricao like 'Falha técnica%' or t.descricao like 'Silêncio detectado%' or t.descricao like 'Paciente sem conseguir avançar%') group by 1)
select c.id conversa_id, c.paciente_id, split_part(coalesce(p.nome, 'Paciente'), ' ', 1) nome, c.estado, c.modo, c.ultima_entrada_em,
  coalesce(e.sem_resposta, 0) sem_resposta, coalesce(s.repeticoes, 0) repeticoes, coalesce(e.frustracao, 0) frustracao, coalesce(s.ajudas, 0) ajudas, coalesce(f.falhas, 0) falhas,
  (c.estado in ('questionario', 'questionario_pausado', 'coleta_dados') and c.ultima_entrada_em < now() - interval '24 hours') abandonou_fluxo,
  coalesce(e.sem_resposta, 0) * 3 + coalesce(s.repeticoes, 0) * 2 + coalesce(e.frustracao, 0) * 2 + coalesce(f.falhas, 0) * 4 + coalesce(s.ajudas, 0)
    + case when c.estado in ('questionario', 'questionario_pausado', 'coleta_dados') and c.ultima_entrada_em < now() - interval '24 hours' then 3 else 0 end as gravidade
from clinica.conversas c join clinica.pacientes p on p.id = c.paciente_id
left join e on e.conversa_id = c.id left join s on s.conversa_id = c.id left join f on f.conversa_id = c.id
where c.ultima_entrada_em > now() - interval '7 days'
  and (coalesce(e.sem_resposta, 0) + coalesce(s.repeticoes, 0) + coalesce(e.frustracao, 0) + coalesce(f.falhas, 0) + coalesce(s.ajudas, 0) > 0
       or (c.estado in ('questionario', 'questionario_pausado', 'coleta_dados') and c.ultima_entrada_em < now() - interval '24 hours'));

create table if not exists clinica.canal_melhorias (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  problema text not null,
  proposta text,
  origem text not null default 'revisao' check (origem in ('revisao', 'conversa', 'indicador', 'paciente', 'equipe', 'revisao_semanal')),
  conversa_id uuid references clinica.conversas(id) on delete set null,
  impacto text not null default 'medio' check (impacto in ('alto', 'medio', 'baixo')),
  status text not null default 'aberta' check (status in ('aberta', 'em_andamento', 'feita', 'descartada')),
  resultado text,
  criado_por uuid references clinica.profissionais(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  feita_em timestamptz
);
alter table clinica.canal_melhorias enable row level security;
revoke all on clinica.canal_melhorias from anon, authenticated;
grant select on clinica.v_canal_qualidade, clinica.v_canal_sinalizadas, clinica.v_canal_entradas, clinica.v_canal_saidas to service_role;

-- Backlog inicial: o que a revisão de 01/12/2026 encontrou e ainda não está resolvido
insert into clinica.canal_melhorias (titulo, problema, proposta, origem, impacto) values
('Triagem longa no chat', 'A avaliação inicial tem até ~60 perguntas, uma por mensagem (cerca de 10 min). É o maior risco de abandono.', 'Levar a triagem para WhatsApp Flows (formulário nativo em telas dentro do WhatsApp) e revisar com a direção médica o que pode ficar para depois da 1ª consulta.', 'revisao', 'alto'),
('Canal único com trilha de visitante', 'Quem chega curioso cai direto no termo de telessaúde.', 'Trilhas visitante → pré-avaliação → onboarding → paciente (documento Canal único WhatsApp).', 'revisao', 'alto'),
('Origem do contato', 'Não sabemos de onde cada paciente veio.', 'Capturar o referral dos anúncios, códigos de campanha e pergunta para orgânicos.', 'revisao', 'medio'),
('Lembrete de questionário pausado', 'Quem pausa a avaliação não recebe lembrete para voltar.', 'Régua: lembrete gentil 24 h depois, uma única vez.', 'revisao', 'medio'),
('Modelos de mensagem aprovados na Meta', 'Fora da janela de 24 h só modelos aprovados funcionam; hoje os modelos estão desativados.', 'Submeter e ativar os modelos de utilidade (lembrete de consulta, receita pronta, retomada).', 'revisao', 'alto');
