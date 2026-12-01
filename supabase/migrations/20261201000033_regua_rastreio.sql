-- Régua: rastreio de bem-estar a cada 4 semanas (começa no dia 7 de tratamento). Entra como rascunho:
-- só passa a valer depois da aprovação do diretor técnico na tela Régua de contatos.
insert into clinica.regua_regras (id, ordem, nome, descricao, gatilho, parametros, mensagem, botoes, modelo_wa, prioridade, essencial, cria_tarefa, validade_horas, status) values
 ('rastreio_bem_estar', 65, 'Rastreio de bem-estar', 'A cada 4 semanas desde o dia 7: humor (PHQ-2), ansiedade (GAD-2), comportamento alimentar e prontidão para exercício', 'rastreio_periodico', '{"inicio":7,"a_cada":28}',
  'Hora do nosso rastreio de bem-estar: são 9 perguntas rápidas sobre humor, alimentação e exercício. Suas respostas ajudam a equipe a cuidar de você além do peso.',
  '[{"id":"rastreio","titulo":"Responder agora"},{"id":"humano","titulo":"Falar com a equipe"}]', 'acompanhamento_semana', 'clinica', false, null, 72, 'rascunho')
on conflict (id) do nothing;
