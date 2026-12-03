-- Farmacêutico na equipe (aprendizado do concorrente): perfil e área próprios. Valores de enum em migração separada.
alter type clinica.papel add value if not exists 'farmaceutico';
alter type clinica.dominio add value if not exists 'farmaceutico';
