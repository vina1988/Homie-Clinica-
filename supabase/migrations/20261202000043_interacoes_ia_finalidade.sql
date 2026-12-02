-- O registro de uso de IA recusava finalidades novas (personalizar_plano, agente_*, encaminhamento...) e a falha era
-- silenciosa: essas chamadas ficavam fora do inventário de IA (Res. CFM 2.454/2026). Passa a aceitar qualquer
-- identificador simples, mantendo um formato controlado.
alter table clinica.interacoes_ia drop constraint if exists interacoes_ia_finalidade_check;
alter table clinica.interacoes_ia add constraint interacoes_ia_finalidade_check check (finalidade ~ '^[a-z][a-z0-9_]{2,60}$');
