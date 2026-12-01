-- Caixa de conversas do WhatsApp no console: uma linha por conversa com a última mensagem.
create or replace view clinica.v_conversas with (security_invoker = true) as
select c.id as conversa_id, c.paciente_id, p.nome, right(p.wa_id, 4) as wa_final, p.teste, p.canal,
       c.estado, c.modo, c.profissional_atribuido, pr.nome as atribuido_nome, c.ultima_entrada_em,
       (c.ultima_entrada_em is not null and c.ultima_entrada_em > now() - interval '23 hours 30 minutes') as dentro_janela,
       u.direcao as ultima_direcao, u.autor::text as ultimo_autor, left(u.conteudo, 140) as ultimo_texto, u.created_at as ultima_em,
       (select count(*) from clinica.tarefas t where t.paciente_id = c.paciente_id and t.tipo in ('escalonamento_conversa','urgencia') and t.status in ('aberta','em_andamento')) as tarefas_abertas
from clinica.conversas c
join clinica.pacientes p on p.id = c.paciente_id
left join clinica.profissionais pr on pr.id = c.profissional_atribuido
left join lateral (select m.direcao, m.autor, m.conteudo, m.created_at from clinica.mensagens m where m.conversa_id = c.id order by m.created_at desc limit 1) u on true;
revoke all on clinica.v_conversas from anon, authenticated;
grant select on clinica.v_conversas to service_role;
create index if not exists mensagens_conversa_criada_idx on clinica.mensagens (conversa_id, created_at desc);
