grant select, insert, update, delete on clinica.niveis_acesso, clinica.modulos, clinica.permissoes_perfil, clinica.permissoes_profissional to service_role;
grant select on clinica.niveis_acesso, clinica.modulos, clinica.permissoes_perfil, clinica.permissoes_profissional to authenticated;
alter default privileges in schema clinica grant select, insert, update, delete on tables to service_role;
