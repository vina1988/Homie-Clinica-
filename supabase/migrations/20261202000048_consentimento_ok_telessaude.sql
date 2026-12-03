-- Decisão do diretor técnico (02/12/2026): o alerta de consentimento exige só o aceite de telessaúde.
-- Base legal do tratamento de dados de saúde para o cuidado: LGPD art. 11, II, f (tutela da saúde). A política de privacidade deve citar essa base.
do $$
declare d text;
begin
  d := pg_get_viewdef('clinica.v_kanban'::regclass, true);
  d := replace(d, '( VALUES (''lgpd_dados_saude''::text), (''telessaude''::text)) v(t)', '( VALUES (''telessaude''::text)) v(t)');
  if position('lgpd_dados_saude' in d) > 0 then raise exception 'trecho do consentimento não encontrado'; end if;
  execute 'create or replace view clinica.v_kanban as ' || d;
end $$;
