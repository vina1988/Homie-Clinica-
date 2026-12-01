-- Advisor de segurança: função de gatilho com search_path fixo e sem execução por papéis públicos.
alter function clinica.marcar_teste() set search_path = '';
revoke all on function clinica.marcar_teste() from public, anon, authenticated;
