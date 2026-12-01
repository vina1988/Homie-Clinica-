-- Régua de contatos automáticos (touchpoints) pelo WhatsApp: regras aprovadas pelo diretor técnico, limites de frequência,
-- horário, descadastro e registro de cada envio (inclusive os que não saíram e por quê).
-- Sem forma de pagamento na Meta, contatos fora da janela de 24 h ficam "aguardando janela" e saem quando o paciente escrever.

create table if not exists clinica.regua_regras (
  id text primary key,
  nome text not null,
  descricao text not null,
  gatilho text not null,                       -- evento avaliado pelo agendador (ver _shared/regua.ts)
  parametros jsonb not null default '{}',      -- ex.: {"dias": 14} ou {"dias_lista": [2,7]}
  mensagem text not null,                      -- texto dentro da janela de 24 h
  botoes jsonb not null default '[]',          -- [{id, titulo}]
  modelo_wa text,                              -- modelo aprovado na Meta (fora da janela, quando houver pagamento)
  prioridade text not null default 'operacional' check (prioridade in ('clinica','operacional','educativa')),
  essencial boolean not null default false,    -- clínica/segurança: fura o limite de frequência e o descadastro
  cria_tarefa jsonb,                           -- {"tipo": "...", "prioridade": "...", "descricao": "..."}
  validade_horas int not null default 72,      -- quanto tempo um envio pode esperar a janela/horário antes de expirar
  status text not null default 'rascunho' check (status in ('rascunho','aprovada','desligada')),
  aprovado_por uuid references clinica.profissionais(id),
  aprovado_em timestamptz,
  ordem int not null default 100
);

create table if not exists clinica.regua_envios (
  id uuid primary key default gen_random_uuid(),
  regra_id text not null references clinica.regua_regras(id),
  paciente_id uuid not null references clinica.pacientes(id) on delete cascade,
  chave text not null,                         -- evita repetir o mesmo contato (ex.: "s2", "dose:2026-12-05")
  status text not null default 'pendente' check (status in ('pendente','aguardando_janela','enviado','respondido','expirado','limite','descadastrado','erro')),
  motivo text,
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null,
  enviado_em timestamptz,
  respondido_em timestamptz,
  wa_message_id text,
  unique (paciente_id, regra_id, chave)
);
create index if not exists regua_envios_status on clinica.regua_envios (status, criado_em);
create index if not exists regua_envios_paciente on clinica.regua_envios (paciente_id, enviado_em desc);

create table if not exists clinica.regua_config (
  id int primary key default 1 check (id = 1),
  max_dia int not null default 1,
  max_semana int not null default 3,
  hora_inicio int not null default 8,
  hora_fim int not null default 20,
  fuso text not null default 'America/Sao_Paulo',
  templates_ativos boolean not null default false,   -- liga quando houver pagamento e modelos aprovados na Meta
  atualizado_por uuid references clinica.profissionais(id),
  atualizado_em timestamptz default now()
);
insert into clinica.regua_config (id) values (1) on conflict do nothing;

alter table clinica.pacientes add column if not exists optout_proativo boolean not null default false;
alter table clinica.pacientes add column if not exists optout_em timestamptz;

alter table clinica.regua_regras enable row level security;
alter table clinica.regua_envios enable row level security;
alter table clinica.regua_config enable row level security;
create policy rr_le on clinica.regua_regras for select to authenticated using (clinica.meu_papel() is not null);
create policy re_le on clinica.regua_envios for select to authenticated using (clinica.pode('seguimento','ver'));
create policy rc_le on clinica.regua_config for select to authenticated using (clinica.meu_papel() is not null);
grant select, insert, update, delete on clinica.regua_regras, clinica.regua_envios, clinica.regua_config to service_role;
grant select on clinica.regua_regras, clinica.regua_envios, clinica.regua_config to authenticated;

-- Régua inicial (rascunho até o diretor técnico aprovar)
insert into clinica.regua_regras (id, ordem, nome, descricao, gatilho, parametros, mensagem, botoes, modelo_wa, prioridade, essencial, cria_tarefa, validade_horas) values
 ('boas_vindas_tratamento', 10, 'Boas-vindas ao tratamento', 'D0: receita emitida', 'receita_emitida', '{}',
  'Seu tratamento começou! A partir de agora a equipe acompanha você toda semana por aqui. Seu plano de cuidado está no menu > Meu plano (ou digite *plano*).',
  '[{"id":"m:plano","titulo":"Ver meu plano"}]', 'boas_vindas_tratamento', 'clinica', true, null, 72),
 ('lembrete_dose', 20, 'Lembrete da dose', 'No dia da aplicação escolhido pelo paciente', 'dia_aplicacao', '{}',
  'Hoje é dia da sua aplicação. Depois de aplicar, toque em “Apliquei” para registrar.',
  '[{"id":"dose:ok","titulo":"Apliquei"},{"id":"humano","titulo":"Falar com a equipe"}]', 'lembrete_dose', 'clinica', true, null, 14),
 ('plano_nao_aberto', 30, 'Plano ainda não aberto', 'D3 depois de publicado, se o paciente não abriu', 'plano_nao_aberto', '{"horas":72}',
  'Seu plano de cuidado está te esperando: metas, sua semana e vídeos para te ajudar.',
  '[{"id":"m:plano","titulo":"Abrir meu plano"}]', 'plano_disponivel', 'operacional', false, null, 72),
 ('exames_pendentes', 40, 'Exames pendentes', 'D2 e D7 depois da avaliação, se a receita depende de exames', 'exames_pendentes', '{"dias_lista":[2,7]}',
  'Para o médico liberar sua receita, faltam seus exames de sangue (glicemia ou hemoglobina glicada, colesterol, rins e fígado). Pode mandar foto ou PDF aqui.',
  '[{"id":"m:arquivos","titulo":"Enviar exames"}]', 'exames_pendentes', 'clinica', true, null, 72),
 ('semana_2_efeitos', 50, 'Semana 2: efeitos', '14 dias de tratamento', 'semana_tratamento', '{"dias":14}',
  'Duas semanas de tratamento! É comum sentir enjoo ou intestino preso no começo. Dicas: coma menos de cada vez, devagar, beba água e evite frituras. Algum sintoma está atrapalhando?',
  '[{"id":"checkin","titulo":"Contar como estou"},{"id":"humano","titulo":"Falar com a equipe"}]', 'acompanhamento_semana', 'clinica', false, null, 72),
 ('semana_4_titulacao', 60, 'Semana 4: revisão de dose', '28 dias de tratamento: aviso ao paciente e tarefa ao médico', 'semana_tratamento', '{"dias":28}',
  'Um mês de tratamento! Nesta semana o médico revisa seus check-ins para decidir o próximo passo da dose. Faça o check-in para ele ter tudo em mãos.',
  '[{"id":"checkin","titulo":"Fazer check-in"}]', 'acompanhamento_semana', 'clinica', false,
  '{"tipo":"retorno","prioridade":"normal","descricao":"Semana 4: revisar titulação (bula) com base nos check-ins."}', 72),
 ('semana_12_reavaliacao', 70, 'Semana 12: reavaliação', '84 dias: estágio de mudança, humor e satisfação', 'semana_tratamento', '{"dias":84}',
  'Três meses juntos! Queremos ajustar seu plano ao seu momento. São 5 perguntas rápidas.',
  '[{"id":"reav","titulo":"Responder agora"}]', 'reavaliacao_trimestral', 'operacional', false, null, 120),
 ('plato_peso', 80, 'Platô de peso', 'Peso estável (variação < 0,5%) em 4 semanas com 3 ou mais medidas', 'plato_peso', '{"semanas":4,"variacao_pct":0.5}',
  'Seu peso ficou estável nas últimas semanas. Isso faz parte do processo, e a equipe vai olhar seu plano com você para ajustar o que for preciso.',
  '[{"id":"humano","titulo":"Falar com a equipe"}]', 'acompanhamento_semana', 'operacional', false,
  '{"tipo":"retorno","prioridade":"normal","descricao":"Platô de peso em 4 semanas: revisar plano (alimentação, força, sono, dose)."}', 72),
 ('receita_vencendo', 90, 'Receita vencendo', '7 dias antes do fim da validade', 'receita_vencendo', '{"dias":7}',
  'Sua receita vence em 7 dias. Para renovar, o médico precisa revisar seu acompanhamento. Faça o check-in desta semana para agilizar.',
  '[{"id":"checkin","titulo":"Fazer check-in"},{"id":"humano","titulo":"Falar com a equipe"}]', 'renovacao_receita', 'clinica', true,
  '{"tipo":"renovacao","prioridade":"normal","descricao":"Receita vence em 7 dias: revisar e renovar."}', 96),
 ('dica_semanal', 100, 'Dica da semana', 'Semanal: conteúdo aprovado do pilar menos cumprido no plano', 'dica_semanal', '{}',
  'Dica da semana para o seu plano:', '[]', 'conteudo_educativo', 'educativa', false, null, 72)
on conflict (id) do nothing;
