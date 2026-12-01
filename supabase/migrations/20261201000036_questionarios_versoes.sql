-- Versões de questionário usadas pelo código (a ausência da v3 da triagem travou pacientes novos em 01/12/2026).
-- A definição versionada fica no git (questionarios.ts / rastreio.ts); aqui só destrava a FK.
insert into clinica.questionarios (id, versao, dominio, titulo, definicao) values
('triagem_inicial', 3, 'medico', 'Avaliação inicial', '{"id":"triagem_inicial","versao":3,"nota":"definição completa no código: supabase/functions/_shared/questionarios.ts"}'::jsonb),
('reavaliacao_trimestral', 1, 'mental', 'Reavaliação trimestral', '{"id":"reavaliacao_trimestral","versao":1,"nota":"definição completa no código: supabase/functions/_shared/questionarios.ts"}'::jsonb),
('rastreio_bem_estar', 1, 'mental', 'Rastreio de bem-estar', '{"id":"rastreio_bem_estar","versao":1,"nota":"definição completa no código: supabase/functions/_shared/rastreio.ts"}'::jsonb)
on conflict (id, versao) do nothing;
