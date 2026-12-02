-- Curadoria de conteúdos para o plano do paciente: vídeos curtos/médios/longos, livros, filmes e séries,
-- escolhidos por pilar, fase da jornada e estágio de mudança. Páginas iniciais de sites saem da biblioteca.
alter table clinica.conteudos_educativos drop constraint if exists conteudos_educativos_tipo_check;
alter table clinica.conteudos_educativos add constraint conteudos_educativos_tipo_check
  check (tipo in ('video','playlist','canal','material','podcast','parceiro','palestra','documentario','filme','serie','livro','artigo'));
alter table clinica.conteudos_educativos drop constraint if exists conteudos_educativos_pilar_check;
alter table clinica.conteudos_educativos add constraint conteudos_educativos_pilar_check
  check (pilar in ('alimentacao','atividade_fisica','sono','estresse_saude_mental','substancias','relacoes','tratamento','obesidade','habitos'));

alter table clinica.conteudos_educativos
  add column if not exists formato text check (formato in ('curto','medio','longo')),
  add column if not exists duracao_min integer check (duracao_min between 1 and 3000),
  add column if not exists fases text[] not null default '{}',
  add column if not exists estagios text[] not null default '{}',
  add column if not exists objetivo text check (objetivo in ('aprender','praticar','inspirar')),
  add column if not exists idioma text check (idioma in ('pt-BR','legendado','en')),
  add column if not exists onde_acessar text,
  add column if not exists gratuito boolean,
  add column if not exists video_id text,
  add column if not exists avisos text,
  add column if not exists motivo_curadoria text,
  add column if not exists curado_por uuid references clinica.profissionais(id),
  add column if not exists criado_em timestamptz not null default now();

update clinica.conteudos_educativos set status = 'arquivado',
  observacao = 'Arquivado na curadoria de 02/12/2026: página inicial de site, sem conteúdo específico para o paciente'
where id in ('abeso-site','cbmev-site','abs-sono','ms-guia-alimentar-pdf','ocrc-unicamp');
update clinica.conteudos_educativos set status = 'arquivado',
  observacao = 'Recurso de segurança (CVV 188), não conteúdo educativo: fica nas mensagens de crise, fora da biblioteca'
where id = 'cvv-188';
update clinica.conteudos_educativos set formato = 'medio', objetivo = 'aprender', idioma = 'pt-BR', gratuito = true, onde_acessar = 'YouTube (grátis)'
where id in ('ms-guia-alimentar','ms-guia-atividade','uece-meu-nutriguia');

insert into clinica.conteudos_educativos (id, pilar, titulo, fonte, tipo, url, descricao, parceiro, status, formato, duracao_min, fases, estagios, objetivo, idioma, onde_acessar, gratuito, video_id, avisos, motivo_curadoria, verificado_em) values
('tedEd-musculos','atividade_fisica','O que faz os músculos crescerem?','TED-Ed (Jeffrey Siegel)','video','https://www.youtube.com/watch?v=2tM1LFFxeKg',
 'Animação curta sobre como o músculo se adapta à carga, à proteína e ao descanso.',false,'rascunho','curto',null,'{tratamento,manutencao}','{preparacao,acao,manutencao}','aprender','legendado','YouTube (grátis, legendas em português)',true,'2tM1LFFxeKg',null,
 'Reforça o porquê do treino de força e da proteína durante o emagrecimento com medicamento (preservar massa magra).','2026-12-02'),
('tedEd-estresse','estresse_saude_mental','Como o estresse afeta o seu corpo','TED-Ed (Sharon Horesh Bergquist)','video','https://www.youtube.com/watch?v=v-t1Z5-oPtU',
 'Animação de cerca de 5 minutos: cortisol, apetite e vontade de comer doce.',false,'rascunho','curto',5,'{}','{}','aprender','legendado','YouTube (grátis, legendas em português)',true,'v-t1Z5-oPtU',null,
 'Liga estresse crônico ao apetite e à fome emocional, sem culpa.','2026-12-02'),
('ted-brewer-habito','habitos','Um jeito simples de largar um mau hábito','TED (Judson Brewer, psiquiatra)','palestra','https://www.ted.com/talks/judson_brewer_a_simple_way_to_break_a_bad_habit?language=pt-br',
 'Palestra de 9 minutos sobre curiosidade e atenção plena para lidar com vontades, inclusive de beliscar.',false,'rascunho','curto',9,'{}','{contemplacao,preparacao,acao,manutencao}','praticar','legendado','Site da TED (grátis, legendas em português)',true,null,null,
 'Ferramenta prática para fome emocional e beliscar; complementa o conteúdo "Fome emocional" da biblioteca do assistente.','2026-12-02'),
('ted-aamodt-dietas','obesidade','Por que as dietas geralmente não funcionam','TED (Sandra Aamodt, neurocientista)','palestra','https://www.ted.com/talks/sandra_aamodt_why_dieting_doesn_t_usually_work?language=pt-br',
 'Como o cérebro defende o peso e por que restrição severa costuma falhar.',false,'rascunho','medio',12,'{avaliacao,tratamento}','{}','aprender','legendado','Site da TED (grátis, legendas em português)',true,null,
 'A palestra é crítica a dietas restritivas e não fala de medicamento; revisar se o tom conversa com o plano.',
 'Tira a culpa: mostra a obesidade como regulação biológica, não falta de força de vontade.','2026-12-02'),
('ted-suzuki-exercicio','atividade_fisica','Os benefícios do exercício para o cérebro','TED (Wendy Suzuki, neurocientista)','palestra','https://www.ted.com/talks/wendy_suzuki_the_brain_changing_benefits_of_exercise?language=pt-br',
 'Palestra de 13 minutos sobre humor, memória e energia com o exercício.',false,'rascunho','medio',13,'{}','{pre_contemplacao,contemplacao,preparacao}','inspirar','legendado','Site da TED (grátis, legendas em português)',true,null,null,
 'Motivação para quem ainda não se exercita: foco em bem-estar, não em peso.','2026-12-02'),
('ted-walker-sono','sono','O sono é o seu superpoder','TED (Matt Walker, cientista do sono)','palestra','https://www.ted.com/talks/matt_walker_sleep_is_your_superpower?language=pt-br',
 'Palestra sobre o que o sono faz pelo corpo e dicas práticas no final.',false,'rascunho','medio',19,'{}','{}','aprender','legendado','Site da TED (grátis, legendas em português)',true,null,
 'Alguns números citados pelo autor foram contestados por pesquisadores; usar como motivação, não como fonte de dados.',
 'Motiva a cuidar do sono, que interfere na fome e na adesão.','2026-12-02'),
('doc-muito-alem-do-peso','alimentacao','Muito Além do Peso (documentário, 2012)','Maria Farinha Filmes / Instituto Alana','documentario','https://www.justwatch.com/br/filme/muito-alem-do-peso',
 'Documentário brasileiro de 84 minutos sobre ultraprocessados, publicidade e alimentação das famílias.',false,'rascunho','longo',84,'{tratamento,manutencao}','{}','inspirar','pt-BR','Pluto TV (grátis, com anúncios), segundo o JustWatch em 02/12/2026',true,null,
 'O foco é a obesidade infantil: indicar sobretudo a quem tem filhos ou cuida da alimentação da casa.',
 'Ajuda a família a entender o ambiente alimentar; conversa com o Guia Alimentar.','2026-12-02'),
('serie-zonas-azuis','relacoes','Como Viver até os 100: os Segredos das Zonas Azuis (série, 2023)','Netflix (Dan Buettner)','serie','https://www.netflix.com/tudum/articles/live-to-100-secrets-of-the-blue-zones-documentary',
 'Série documental em 4 episódios sobre comunidades longevas: movimento natural, comida simples, propósito e vínculos.',false,'rascunho','longo',null,'{tratamento,manutencao,sem_medicacao}','{}','inspirar','legendado','Netflix (assinatura; confirmar disponibilidade no Brasil)',false,null,
 'Defende alimentação majoritariamente vegetal e simplifica a ciência da longevidade; tratar como inspiração de estilo de vida.',
 'Mostra os pilares do estilo de vida (movimento, alimentação, propósito, rede de apoio) de forma leve; bom para a manutenção.','2026-12-02'),
('esp-brene-coragem','estresse_saude_mental','Brené Brown: O Chamado à Coragem (especial, 2019)','Netflix','documentario','https://www.netflix.com/title/81010166',
 'Especial de 76 minutos sobre vulnerabilidade, vergonha e coragem.',false,'rascunho','longo',76,'{}','{}','inspirar','legendado','Netflix (assinatura; confirmar legendas em português do Brasil)',false,null,null,
 'Trabalha vergonha e autocrítica, comuns em quem já tentou emagrecer muitas vezes.','2026-12-02'),
('filme-maratona-brittany','atividade_fisica','A Maratona de Brittany (filme, 2019)','Amazon Studios','filme','https://www.justwatch.com/pt/filme/brittany-runs-a-marathon',
 'Comédia dramática de 103 minutos: uma mulher começa a correr um quarteirão por vez.',false,'rascunho','longo',103,'{tratamento,manutencao}','{preparacao,acao,manutencao}','inspirar','legendado','Prime Video em Portugal (JustWatch, 02/12/2026); confirmar no Brasil',false,null,
 'Há comentários sobre corpo e peso, inclusive do médico da personagem; o curador deve avaliar o risco de estigma antes de aprovar.',
 'Retrata mudança gradual e recaídas com humor; bom para quem está começando a se movimentar.','2026-12-02'),
('livro-habitos-atomicos','habitos','Hábitos Atômicos (James Clear)','Alta Books, 2019 (ISBN 9788550807560)','livro','https://openlibrary.org/books/OL40216430M',
 'Método de pequenas mudanças: tornar o hábito óbvio, atraente, fácil e satisfatório.',false,'rascunho','longo',null,'{tratamento,manutencao,sem_medicacao}','{preparacao,acao,manutencao}','praticar','pt-BR','Livrarias e bibliotecas',false,null,null,
 'Base prática para os micro-hábitos e as estratégias "quando..., eu vou..." do plano.','2026-12-02'),
('livro-poder-do-habito','habitos','O Poder do Hábito (Charles Duhigg)','Objetiva, 2012 (ISBN 9788539004119)','livro','https://www.companhiadasletras.com.br/livro/9788539004119/o-poder-do-habito',
 'Como funciona o ciclo deixa, rotina e recompensa, e como substituir rotinas.',false,'rascunho','longo',null,'{tratamento,manutencao}','{contemplacao,preparacao,acao}','aprender','pt-BR','Livrarias e bibliotecas',false,null,null,
 'Ajuda a entender gatilhos (beliscar, doce à noite) e a trocar a rotina, não só cortar.','2026-12-02'),
('livro-autocompaixao','estresse_saude_mental','Autocompaixão: pare de se torturar e deixe a insegurança para trás (Kristin Neff)','Edição brasileira (confirmar editora)','livro','https://www.goodreads.com/book/show/46130826',
 'Como trocar a autocrítica por gentileza consigo, com exercícios.',false,'rascunho','longo',null,'{}','{}','praticar','pt-BR','Livrarias e bibliotecas',false,null,
 'Confirmar a editora e a disponibilidade da edição brasileira antes de aprovar.',
 'Autocrítica e vergonha atrapalham a adesão; autocompaixão sustenta a mudança.','2026-12-02')
on conflict (id) do nothing;
