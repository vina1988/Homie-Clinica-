-- Consolida tarefas duplicadas criadas antes da correção de 02/12/2026 (cada mensagem no modo humano virava tarefa,
-- e uma avaliação nova não substituía a anterior). Nada é apagado: as duplicadas viram "cancelada" com o motivo.
with conv as (
  select id, row_number() over (partition by paciente_id order by created_at) as n,
         first_value(id) over (partition by paciente_id order by created_at) as mantida
  from clinica.tarefas
  where tipo = 'escalonamento_conversa' and status in ('aberta','em_andamento')
)
update clinica.tarefas t
   set status = 'cancelada', concluida_em = now(),
       resolucao = jsonb_build_object('motivo', 'consolidada na conversa aberta mais antiga', 'mantida', conv.mantida)
  from conv where t.id = conv.id and conv.n > 1;

with rev as (
  select id, row_number() over (partition by paciente_id order by created_at desc) as n,
         first_value(id) over (partition by paciente_id order by created_at desc) as mantida
  from clinica.tarefas
  where status in ('aberta','em_andamento') and descricao like 'Avaliação inicial:%'
)
update clinica.tarefas t
   set status = 'cancelada', concluida_em = now(),
       resolucao = jsonb_build_object('motivo', 'substituida por nova avaliacao', 'mantida', rev.mantida)
  from rev where t.id = rev.id and rev.n > 1;
