-- Evoluções futuras do canal WhatsApp mapeadas em 01/12/2026 a partir dos benchmarks
-- (Found, Form, 9am, biblioteca de widgets da Bolt). Ficam abertas para a revisão semanal;
-- não entram no lançamento. Detalhe nos documentos "Landing: ajustes e referências" e
-- "Verificador de reembolso e ideias da 9am e da Found".
insert into clinica.canal_melhorias (titulo, problema, proposta, origem, impacto, status)
select v.titulo, v.problema, v.proposta, 'equipe', v.impacto, 'aberta'
from (values
  ('Evolução futura: verificador de reembolso pelo WhatsApp',
   'Paciente com plano não sabe quanto do acompanhamento volta pelo reembolso; o remédio para obesidade não tem cobertura obrigatória.',
   'Paciente informa operadora e nome do plano (sem carteirinha, CPF ou senha); a equipe confere a tabela de reembolso e devolve um relatório por tipo de atendimento, com documentos e prazo de 30 dias. Nunca pedir reembolso em nome do paciente (STJ, REsp 1.959.929).',
   'alto'),
  ('Evolução futura: conteúdo pós-prescrição no WhatsApp',
   'Dúvidas frequentes depois da receita (horário da aplicação, dose esquecida, efeitos esperados) chegam como texto livre.',
   'Tropicalizar os widgets da Bolt como fluxos aprovados pelo médico: horário e segurança da aplicação, efeitos colaterais e linha do tempo de efeitos e de resultados, ligados ao check-in e ao detector de risco. Sem marca nem preço de medicamento.',
   'medio'),
  ('Evolução futura: perfil Homie devolvido ao paciente',
   'O paciente não vê o resultado da avaliação de forma resumida.',
   'Resumo do perfil (triagem, rastreio e fenótipo) revisado pelo médico e enviado no WhatsApp depois da avaliação, inspirado no MetabolicPrint da Found.',
   'medio'),
  ('Evolução futura: objetivos na primeira pergunta da avaliação',
   'A avaliação começa por dados clínicos, sem perguntar o que o paciente quer.',
   'Triagem versão 4 abrindo com "Quais são seus objetivos?" (peso com saúde; diabetes ou pressão; alimentação e hábitos), como na 9am, com a regra de versionamento de questionário.',
   'baixo')
) as v(titulo, problema, proposta, impacto)
where not exists (select 1 from clinica.canal_melhorias m where m.titulo = v.titulo);
