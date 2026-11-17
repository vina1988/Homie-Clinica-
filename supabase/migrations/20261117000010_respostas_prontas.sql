-- v0.6: respostas prontas (FAQ para o robô + modelos para a equipe) com aprovação da direção técnica e medição de uso.
-- Conteúdo-fonte: conteudo/gerar.py → conteudo/respostas.json. Tudo nasce como rascunho; o robô só usa FAQ aprovada e sem "[A DEFINIR".
create table if not exists clinica.respostas_prontas (
  id text primary key,
  tipo text not null check (tipo in ('faq','modelo')),
  categoria text not null,
  volume text not null default 'media' check (volume in ('alta','media','baixa')),
  titulo text not null,
  pergunta text,
  palavras_chave text[] not null default '{}',
  texto text not null,
  canal text not null default 'bot' check (canal in ('bot','equipe')),
  clinico boolean not null default false,
  observacao text,
  -- clinica = todos os pacientes; direto = pacientes da própria clínica; outro valor = código do canal parceiro (clinica.canais)
  escopo text not null default 'clinica',
  status text not null default 'rascunho' check (status in ('rascunho','aprovado','arquivado')),
  aprovado_por uuid references clinica.profissionais(id),
  aprovado_em timestamptz,
  atualizado_em timestamptz not null default now()
);
create table if not exists clinica.respostas_usos (
  id bigint generated always as identity primary key,
  resposta_id text not null references clinica.respostas_prontas(id) on delete cascade,
  paciente_id uuid references clinica.pacientes(id) on delete set null,
  canal text not null check (canal in ('bot','equipe')),
  util boolean,
  criado_em timestamptz not null default now()
);
create index if not exists respostas_usos_r on clinica.respostas_usos (resposta_id, criado_em desc);

-- escopo: 'clinica' ou um canal cadastrado. Aprovação: FAQ clínica só por médico/diretor técnico; nada com pendência "[A DEFINIR" pode ser aprovado; editar texto aprovado volta a rascunho
create or replace function clinica.respostas_regras() returns trigger language plpgsql set search_path = clinica, public as $$
begin
  if new.status = 'aprovado' and new.texto like '%[A DEFINIR%' then raise exception 'resposta com pendência [A DEFINIR] não pode ser aprovada'; end if;
  if new.escopo <> 'clinica' and not exists (select 1 from clinica.canais c where c.codigo = new.escopo) then
    raise exception 'escopo % não é um canal cadastrado', new.escopo;
  end if;
  if tg_op = 'UPDATE' and old.status = 'aprovado' and new.texto <> old.texto then
    new.status := 'rascunho'; new.aprovado_por := null; new.aprovado_em := null;
  end if;
  new.atualizado_em := now();
  return new;
end $$;
drop trigger if exists respostas_regras on clinica.respostas_prontas;
create trigger respostas_regras before insert or update on clinica.respostas_prontas for each row execute function clinica.respostas_regras();

alter table clinica.respostas_prontas enable row level security;
alter table clinica.respostas_usos enable row level security;
create policy rp_le on clinica.respostas_prontas for select to authenticated using (clinica.meu_papel() is not null);
create policy ru_le on clinica.respostas_usos for select to authenticated using (clinica.meu_papel() is not null);
grant select on clinica.respostas_prontas, clinica.respostas_usos to authenticated;
grant all on clinica.respostas_prontas, clinica.respostas_usos to service_role;

create or replace view clinica.v_respostas with (security_invoker = true) as
select r.*, (select count(*) from clinica.respostas_usos u where u.resposta_id = r.id and u.criado_em > now() - interval '30 days') as usos_30d,
  (select count(*) filter (where u.util) from clinica.respostas_usos u where u.resposta_id = r.id) as uteis,
  (length(r.texto) - length(replace(r.texto, '[A DEFINIR', ''))) / 10 as pendencias
from clinica.respostas_prontas r;
grant select on clinica.v_respostas to authenticated;
grant all on clinica.v_respostas to service_role;

insert into clinica.respostas_prontas (id, tipo, categoria, volume, titulo, pergunta, palavras_chave, texto, canal, clinico, observacao, escopo) values
('sint_nausea','faq','Sintomas e efeitos','alta','Estou com enjoo. É normal?','Estou com enjoo. É normal?',array['enjoo','enjoada','enjoado','nausea','náusea','ânsia','ansia']::text[],'O enjoo é o efeito mais comum, principalmente nas primeiras semanas e logo depois de subir a dose, e costuma melhorar com o tempo. O que ajuda:
• comer porções menores e parar ao sentir saciedade
• evitar frituras, gordura e comer muito rápido
• beber água ao longo do dia, em goles

Vou registrar para a equipe acompanhar. Se tiver dor forte na barriga, vômitos que não param, pele ou olhos amarelados, desmaio ou alteração súbita da visão, procure o pronto-socorro ou ligue 192 e nos avise.','bot',true,null,'clinica'),
('sint_constipacao','faq','Sintomas e efeitos','alta','Estou com intestino preso','Estou com intestino preso',array['intestino preso','prisão de ventre','prisao de ventre','constipação','constipacao','não consigo evacuar']::text[],'Intestino preso é comum com esse tipo de medicação. O que ajuda:
• aumentar fibras (frutas com casca, verduras, aveia, feijão)
• beber mais água (cerca de 2 litros por dia, se não houver restrição)
• caminhar ou se movimentar todos os dias

Se passar de 3 dias sem evacuar ou vier com dor forte, me avise para a equipe avaliar.','bot',true,null,'clinica'),
('sint_diarreia','faq','Sintomas e efeitos','media','Estou com diarreia','Estou com diarreia',array['diarreia','diarréia','intestino solto','evacuando muito']::text[],'Diarreia leve pode acontecer, principalmente no início. Beba bastante líquido (água, soro caseiro ou de farmácia) e prefira alimentos leves. Se durar mais de 2 dias, tiver sangue, febre ou muita fraqueza, me avise que a equipe vai te orientar.','bot',true,null,'clinica'),
('sint_vomito','faq','Sintomas e efeitos','media','Vomitei, o que faço?','Vomitei, o que faço?',array['vomitei','vômito','vomito','vomitando']::text[],'Um episódio isolado de vômito pode acontecer. Faça pausas na alimentação, beba líquidos aos poucos e volte a comer em porções pequenas.

Se os vômitos não pararem, se não conseguir beber água ou se sentir muito fraco(a), *não aplique a próxima dose* e me avise: a equipe precisa te avaliar. Se tiver dor forte na barriga, vômitos que não param, pele ou olhos amarelados, desmaio ou alteração súbita da visão, procure o pronto-socorro ou ligue 192 e nos avise.','bot',true,null,'clinica'),
('sint_azia','faq','Sintomas e efeitos','media','Estou com azia ou refluxo','Estou com azia ou refluxo',array['azia','refluxo','queimação','queimacao','arroto']::text[],'Azia e refluxo podem aparecer porque o estômago esvazia mais devagar. Ajuda: refeições menores, evitar deitar logo após comer, reduzir café, álcool, frituras e alimentos muito ácidos. Se for frequente, me avise para a equipe avaliar.','bot',true,null,'clinica'),
('sint_cansaco','faq','Sintomas e efeitos','media','Estou cansado(a) ou com tontura','Estou cansado(a) ou com tontura',array['cansaço','cansaco','fraqueza','tontura','tonto','tonta','sem energia']::text[],'Cansaço e tontura podem estar ligados a comer e beber pouco. Tente manter refeições regulares com proteína e beber água ao longo do dia. Se você usa remédio para diabetes, meça a glicemia se tiver.

Se a tontura for forte, vier com suor frio, desmaio ou palpitação, procure atendimento e me avise.','bot',true,null,'clinica'),
('sint_cabelo','faq','Sintomas e efeitos','baixa','Meu cabelo está caindo','Meu cabelo está caindo',array['cabelo caindo','queda de cabelo','cabelo']::text[],'A queda de cabelo pode acontecer quando a perda de peso é rápida ou a alimentação tem pouca proteína, e costuma ser temporária. Garanta proteína em todas as refeições. Vou registrar para a equipe e a nutrição avaliarem no seu próximo acompanhamento.','bot',true,null,'clinica'),
('sint_local','faq','Sintomas e efeitos','baixa','O local da aplicação ficou vermelho','O local da aplicação ficou vermelho',array['vermelho','coceira','caroço','caroco','local da aplicação','inchado']::text[],'Vermelhidão ou coceira leve no local costuma passar em poucos dias. Faça rodízio dos locais (barriga, coxa, braço) a cada aplicação. Se ficar muito inchado, quente, doloroso ou com secreção, me avise.','bot',true,null,'clinica'),
('sint_fome','faq','Sintomas e efeitos','media','Não estou sentindo fome nenhuma','Não estou sentindo fome nenhuma',array['sem fome','não tenho fome','nao tenho fome','não consigo comer','esqueço de comer']::text[],'Menos fome é esperado, mas é importante não ficar sem comer: o corpo precisa de proteína para preservar os músculos. Faça pelo menos 3 refeições pequenas com uma fonte de proteína (ovo, frango, peixe, carne, iogurte, feijão). Se estiver difícil comer qualquer coisa, me avise.','bot',true,null,'clinica'),
('sint_humor','faq','Sintomas e efeitos','baixa','Estou me sentindo triste ou ansioso(a)','Estou me sentindo triste ou ansioso(a)',array['triste','ansioso','ansiosa','desanimado','desanimada','deprimido','deprimida']::text[],'Obrigado por contar. Mudanças no humor merecem atenção e fazem parte do cuidado. Vou pedir para a equipe falar com você; temos acompanhamento psicológico no programa.

Se estiver em sofrimento intenso ou pensando em se machucar, ligue para o CVV no 188 (24 horas) ou procure o pronto-socorro.','equipe',true,'Sempre gera tarefa para a equipe; ideação passa pela triagem de alerta antes.','clinica'),
('sint_alerta','faq','Sintomas e efeitos','baixa','Quais sinais exigem procurar atendimento?','Quais sinais exigem procurar atendimento?',array['quando procurar','sinal de alerta','emergência','emergencia','pronto socorro']::text[],'Procure o pronto-socorro ou ligue 192 se tiver:
• dor forte na barriga, que pode ir para as costas
• vômitos que não param ou não conseguir beber água
• pele ou olhos amarelados
• alteração súbita da visão
• desmaio, falta de ar ou dor no peito
• inchaço no rosto ou na garganta

Nesses casos, não aplique a próxima dose e nos avise.','bot',true,null,'clinica'),
('med_esqueci','faq','Medicação e aplicação','alta','Esqueci de aplicar a dose. E agora?','Esqueci de aplicar a dose. E agora?',array['esqueci','esqueci de aplicar','perdi a dose','atrasei','não apliquei','nao apliquei']::text[],'Sem problema, acontece. A regra depende do remédio:
• *semaglutida*: se passaram até 5 dias do dia certo, aplique assim que lembrar; se passaram mais de 5 dias, pule essa dose e aplique a próxima no dia normal
• *tirzepatida*: se passaram até 4 dias, aplique assim que lembrar; se passaram mais de 4 dias, pule e siga no dia normal

Nunca aplique duas doses para compensar. Se ficou 2 semanas ou mais sem aplicar, fale com a equipe antes de voltar.','bot',true,'Conferir com a bula de cada produto dispensado (genéricos e similares podem diferir).','clinica'),
('med_como_aplicar','faq','Medicação e aplicação','alta','Como aplico a caneta?','Como aplico a caneta?',array['como aplicar','aplicação','aplicacao','caneta','agulha','injeção','injecao']::text[],'A aplicação é embaixo da pele, uma vez por semana, no mesmo dia da semana:
1. Lave as mãos e confira a dose na caneta
2. Escolha o local: barriga (a 5 cm do umbigo), coxa ou parte de trás do braço
3. Aplique conforme o folheto da sua caneta e segure pelo tempo indicado
4. Troque o local a cada semana

Se quiser, envio o vídeo de aplicação [A DEFINIR: link do vídeo oficial]. Dúvida na hora? Me chame.','bot',true,null,'clinica'),
('med_horario','faq','Medicação e aplicação','media','Posso aplicar em qualquer horário?','Posso aplicar em qualquer horário?',array['horário','horario','que hora','antes ou depois de comer','jejum']::text[],'Pode aplicar em qualquer horário do dia, com ou sem comida. O importante é manter o mesmo dia da semana. Se precisar mudar o dia, fale com a equipe para orientarmos o intervalo.','bot',true,null,'clinica'),
('med_conservar','faq','Medicação e aplicação','media','Como guardo a caneta?','Como guardo a caneta?',array['guardar','geladeira','conservar','temperatura','viagem','calor']::text[],'Antes do primeiro uso, guarde a caneta na geladeira (2 a 8 °C), longe do congelador, e nunca congele. Depois de começar a usar, o tempo que ela pode ficar fora da geladeira muda conforme a caneta: confira o folheto do seu produto. Não deixe no carro, no sol ou perto de fonte de calor. Em viagem, leve na bagagem de mão, de preferência em bolsa térmica.','bot',true,'Prazos fora da geladeira variam por produto: manter a orientação genérica + folheto.','clinica'),
('med_alcool','faq','Medicação e aplicação','media','Posso beber álcool?','Posso beber álcool?',array['álcool','alcool','cerveja','vinho','beber','bebida']::text[],'O álcool pode piorar enjoo, azia e hipoglicemia (em quem usa remédios para diabetes), além de somar calorias. Se for beber, prefira pouca quantidade, junto com comida, e beba água. Para quem tem histórico de pancreatite ou problema no fígado, o ideal é evitar.','bot',true,null,'clinica'),
('med_outros_remedios','faq','Medicação e aplicação','media','Posso tomar com meus outros remédios?','Posso tomar com meus outros remédios?',array['outros remédios','outros remedios','interação','interacao','anticoncepcional','remédio de pressão','insulina']::text[],'Na maioria dos casos, sim, mas cada situação precisa ser avaliada pelo médico. Me diga quais remédios você usa (nome e dose) que eu repasso para a equipe médica. Atenção: quem usa insulina ou remédio para diabetes pode precisar de ajuste; e anticoncepcional oral pode ter a absorção alterada com a tirzepatida, por isso fale com o médico.','equipe',true,'Sempre revisão médica individual.','clinica'),
('med_quando_efeito','faq','Medicação e aplicação','alta','Quando vou começar a ver resultado?','Quando vou começar a ver resultado?',array['quando faz efeito','resultado','não estou emagrecendo','nao estou emagrecendo','demora','quanto vou perder']::text[],'As primeiras semanas são de adaptação, com doses baixas para o corpo se acostumar; a perda de peso costuma ficar mais clara depois que a dose sobe, ao longo dos primeiros 2 a 3 meses. Cada pessoa responde de um jeito. O check-in semanal ajuda o médico a ajustar o plano no momento certo.','bot',true,null,'clinica'),
('med_aumentar_dose','faq','Medicação e aplicação','alta','Quando a dose vai aumentar?','Quando a dose vai aumentar?',array['aumentar a dose','subir a dose','próxima dose','proxima dose','dose maior']::text[],'A dose sobe aos poucos, em geral a cada 4 semanas, conforme você tolera e responde. Quem decide é o médico, a partir dos seus check-ins. Não aumente por conta própria: quando for a hora, você recebe a orientação e a receita por aqui.','bot',true,null,'clinica'),
('med_parar','faq','Medicação e aplicação','media','Posso parar o tratamento?','Posso parar o tratamento?',array['parar','quero parar','desistir','interromper','suspender']::text[],'Você pode decidir parar, mas recomendamos conversar antes com a equipe: ao interromper, o peso costuma voltar se o plano não for ajustado, e às vezes um efeito incômodo tem solução. Quer que eu peça para alguém da equipe falar com você?','equipe',true,'Risco de abandono: gera tarefa de retenção.','clinica'),
('med_gravidez','faq','Medicação e aplicação','baixa','Posso usar se quiser engravidar?','Posso usar se quiser engravidar?',array['grávida','gravida','engravidar','gravidez','amamentando','amamentar']::text[],'Esses remédios não devem ser usados na gravidez nem na amamentação. Se você está grávida, acha que pode estar ou planeja engravidar, *não aplique a próxima dose* e me avise agora para a equipe médica orientar a suspensão com segurança.','equipe',true,null,'clinica'),
('med_generico','faq','Medicação e aplicação','media','Qual é a diferença entre as canetas e marcas?','Qual é a diferença entre as canetas e marcas?',array['marca','genérico','generico','ozivy','ozempic','wegovy','mounjaro','diferença']::text[],'A escolha do medicamento e da dose é sempre do médico, depois da avaliação, considerando sua saúde e seus objetivos. Se tiver dúvida sobre o medicamento indicado para você, posso pedir para a equipe médica explicar.','equipe',true,'Não comparar marcas pelo robô.','clinica'),
('cons_como_funciona','faq','Consulta e receita','alta','Como funciona a avaliação médica?','Como funciona a avaliação médica?',array['como funciona','avaliação','avaliacao','consulta','médico','medico']::text[],'Funciona assim:
1. Você responde o questionário de saúde
2. Um médico revisa suas respostas; em alguns casos pede mais informações ou uma consulta por vídeo
3. Se houver indicação, o médico monta seu plano e a receita

Preencher o questionário não garante a prescrição: a decisão é sempre médica. Você também pode pedir atendimento presencial quando quiser.','bot',false,null,'clinica'),
('cons_prazo','faq','Consulta e receita','alta','Quanto tempo demora a resposta do médico?','Quanto tempo demora a resposta do médico?',array['quanto tempo','demora','prazo','resposta do médico','quando vou ter resposta']::text[],'A revisão médica é feita em até [A DEFINIR: prazo, ex.: 24 h úteis]. Se o médico precisar de mais informações ou de uma consulta por vídeo, você recebe as opções por aqui.','bot',false,null,'clinica'),
('cons_presencial','faq','Consulta e receita','baixa','Posso ter consulta presencial?','Posso ter consulta presencial?',array['presencial','pessoalmente','consultório','consultorio']::text[],'Sim. Você pode pedir atendimento presencial sempre que quiser, e o médico também pode indicá-lo. Me diga sua cidade que eu verifico as opções para você.','equipe',false,null,'clinica'),
('cons_receita','faq','Consulta e receita','alta','Como recebo a receita?','Como recebo a receita?',array['receita','prescrição','prescricao','receita digital']::text[],'A receita é digital, assinada pelo médico, e chega por aqui [A DEFINIR: e por e-mail?]. Ela vale por 90 dias, pode ser usada na farmácia de sua escolha e fica retida lá na hora da compra. Antes de vencer, o médico revisa seu acompanhamento para renovar.','bot',false,null,'clinica'),
('cons_renovar','faq','Consulta e receita','media','Minha receita vai vencer','Minha receita vai vencer',array['renovar','receita vencida','vencer','venceu']::text[],'Vou avisar a equipe médica para revisar seu acompanhamento e renovar a receita. Para isso, é importante o seu check-in estar em dia. Faça agora, se ainda não fez esta semana.','bot',false,null,'clinica'),
('cons_falar_medico','faq','Consulta e receita','media','Quero falar com o médico','Quero falar com o médico',array['falar com o médico','falar com medico','médico responsável','atendente','humano','pessoa']::text[],'Claro. Vou chamar a equipe e alguém responde por aqui em até [A DEFINIR: prazo de resposta humana]. Se for urgente (dor forte, vômitos que não param, pele amarelada, desmaio), procure o pronto-socorro ou ligue 192.','bot',false,null,'clinica'),
('cons_exames','faq','Consulta e receita','media','Preciso fazer exames?','Preciso fazer exames?',array['exame','exames','exame de sangue','laboratório']::text[],'Alguns exames ajudam o médico a montar e acompanhar seu tratamento com segurança (por exemplo, glicemia, função renal e outros, conforme o caso). Se o médico pedir, a guia chega por aqui. Se você já tem exames recentes, pode enviar a foto ou o PDF nesta conversa.','bot',false,null,'clinica'),
('pag_preco','faq','Pagamento e plano','alta','Quanto custa?','Quanto custa?',array['preço','preco','valor','quanto custa','custo']::text[],'[A DEFINIR: valores da consulta e do acompanhamento na clínica]. O valor aparece antes de você contratar. Lembrando: contratar o acompanhamento não garante a prescrição de medicamento; isso depende da avaliação médica.','bot',false,null,'direto'),
('pag_formas','faq','Pagamento e plano','alta','Quais as formas de pagamento?','Quais as formas de pagamento?',array['forma de pagamento','pix','cartão','cartao','boleto','parcelar','parcela']::text[],'[A DEFINIR: formas aceitas (Pix, cartão, parcelamento)]. O pagamento é feito pelo link seguro [A DEFINIR: link]. Nunca pedimos senha ou dados de cartão pelo WhatsApp.','bot',false,null,'direto'),
('pag_assinatura','faq','Pagamento e plano','media','É assinatura? Vou ser cobrado todo mês?','É assinatura? Vou ser cobrado todo mês?',array['assinatura','mensalidade','cobrança mensal','cobrado todo mês','recorrente']::text[],'[A DEFINIR: modelo de cobrança da clínica (por consulta ou acompanhamento mensal) e como funciona a renovação].','bot',false,null,'direto'),
('pag_reembolso','faq','Pagamento e plano','media','Se o médico não indicar o tratamento, tenho reembolso?','Se o médico não indicar o tratamento, tenho reembolso?',array['reembolso','devolução','devolucao','estorno','dinheiro de volta','não indicado']::text[],'[A DEFINIR: política de reembolso quando não há indicação médica e prazo de estorno]. Se precisar, posso abrir uma solicitação com o suporte agora.','equipe',false,null,'direto'),
('pag_cancelar','faq','Pagamento e plano','media','Como cancelo?','Como cancelo?',array['cancelar','cancelamento','desistir do plano']::text[],'[A DEFINIR: política de cancelamento e arrependimento]. Antes de cancelar, se o motivo for algum efeito ou dificuldade com o tratamento, posso chamar a equipe para ajudar. Quer que eu abra a solicitação de cancelamento?','equipe',false,'Código de Defesa do Consumidor: direito de arrependimento em 7 dias para contratação a distância (art. 49). Validar com o jurídico.','direto'),
('pag_nota','faq','Pagamento e plano','baixa','Preciso de nota fiscal ou recibo','Preciso de nota fiscal ou recibo',array['nota fiscal','recibo','comprovante','reembolso do plano de saúde']::text[],'[A DEFINIR: como emitir nota/recibo]. Para pedir reembolso ao seu plano de saúde, a nota da consulta pode ajudar; cada operadora tem regras próprias.','bot',false,null,'direto'),
('pag_falhou','faq','Pagamento e plano','media','Meu pagamento não foi aprovado','Meu pagamento não foi aprovado',array['pagamento recusado','não aprovado','nao aprovado','deu erro','cartão recusado']::text[],'Isso pode acontecer por limite, dados digitados ou bloqueio do banco. Tente de novo pelo link [A DEFINIR: link] ou use outra forma de pagamento. Se o problema continuar, me avise que o suporte verifica.','bot',false,null,'direto'),
('ent_onde_comprar','faq','Medicamento: compra e entrega','alta','Onde compro o medicamento?','Onde compro o medicamento?',array['onde comprar','onde compro','qual farmácia','qual farmacia','comprar o remédio','comprar o remedio','farmácia','farmacia']::text[],'A receita é sua e pode ser usada na farmácia de sua escolha, presencial ou on-line. Como esse tipo de medicamento tem a receita retida, leve ou envie a receita digital no momento da compra. A clínica não vende medicamentos.','bot',false,'Não citar farmácia específica.','clinica'),
('ent_entrega_direto','faq','Medicamento: compra e entrega','media','Qual o prazo de entrega do remédio?','Qual o prazo de entrega do remédio?',array['prazo de entrega','quando chega','entrega','rastreio','rastrear','pedido','frete','não chegou','nao chegou']::text[],'Prazo, frete e rastreio são combinados com a farmácia onde você comprou. Se a entrega atrasar e a sua próxima aplicação estiver chegando, me avise: a equipe médica orienta como ajustar o dia, sem prejuízo ao tratamento.','bot',false,null,'direto'),
('ent_temperatura','faq','Medicamento: compra e entrega','media','O remédio chegou quente / a embalagem estava aberta','O remédio chegou quente / a embalagem estava aberta',array['chegou quente','gelo derreteu','embalagem aberta','chegou violado','danificado']::text[],'Não use a caneta por enquanto. Guarde-a na geladeira e me envie uma foto da embalagem e do que veio dentro: a equipe avalia se é seguro usar. A troca é feita com a farmácia onde você comprou.','equipe',true,null,'clinica'),
('bolt_plano','faq','Parceiro','alta','Dúvidas de plano, pagamento ou cancelamento (Bolt Med)','Dúvidas de plano, pagamento ou cancelamento (Bolt Med)',array['preço','preco','valor','quanto custa','pagamento','pagar','pix','cartão','cartao','boleto','assinatura','mensalidade','cancelar','cancelamento','reembolso','estorno','nota fiscal','cobrança','cobranca','plano']::text[],'Plano, pagamento, cancelamento e reembolso são tratados pela Bolt Med, onde você contratou: [A DEFINIR: canal de atendimento da Bolt Med]. A Homie é a clínica que cuida do seu acompanhamento de saúde: dúvidas sobre sintomas, medicação, receita e consultas são comigo.','bot',false,'Depende do contrato de parceria (quem cobra a consulta do paciente e o canal de atendimento do parceiro).','bolt'),
('bolt_entrega','faq','Parceiro','alta','Onde está meu pedido? (Bolt Med)','Onde está meu pedido? (Bolt Med)',array['prazo de entrega','quando chega','entrega','rastreio','rastrear','pedido','frete','não chegou','nao chegou']::text[],'Se você comprou o medicamento por meio da Bolt Med, prazo, rastreio e entrega são tratados por ela: [A DEFINIR: canal de atendimento da Bolt Med]. Se a entrega atrasar e a sua próxima aplicação estiver chegando, me avise: a equipe médica orienta como ajustar o dia.','bot',false,'Depende do contrato de parceria.','bolt'),
('prog_inclui','faq','Programa e acompanhamento','alta','O que está incluído no programa?','O que está incluído no programa?',array['o que inclui','incluso','programa','acompanhamento','nutricionista','psicólogo','psicologo']::text[],'A Homie faz o acompanhamento contínuo da obesidade com equipe multiprofissional: avaliação e seguimento médico, check-in semanal por aqui e, conforme o seu plano de cuidado, enfermagem, nutrição, psicologia e educação física [A DEFINIR: o que cada modalidade de acompanhamento inclui].','bot',false,null,'clinica'),
('prog_checkin','faq','Programa e acompanhamento','alta','Para que serve o check-in semanal?','Para que serve o check-in semanal?',array['check-in','checkin','questionário semanal','por que responder']::text[],'O check-in leva 1 minuto e mostra ao médico seu peso, a dose aplicada, os sintomas e o humor. Com isso, ele decide o momento certo de ajustar a dose e percebe cedo qualquer problema. Para fazer agora, digite *check-in*.','bot',false,null,'clinica'),
('prog_alimentacao','faq','Programa e acompanhamento','media','O que devo comer?','O que devo comer?',array['o que comer','dieta','alimentação','alimentacao','cardápio','cardapio','proteína','proteina']::text[],'O básico que mais ajuda durante o tratamento:
• proteína em todas as refeições (ovo, frango, peixe, carne, iogurte, feijão)
• verduras e legumes
• porções menores, comendo devagar
• água ao longo do dia

Seu plano de alimentação está em *menu > Meu plano*. Para orientação individual, posso agendar com a nutrição.','bot',false,null,'clinica'),
('prog_exercicio','faq','Programa e acompanhamento','media','Preciso fazer exercício?','Preciso fazer exercício?',array['exercício','exercicio','academia','musculação','musculacao','treino','caminhada']::text[],'Sim, ajuda muito, principalmente o treino de força (musculação ou exercícios com o peso do corpo) 2 a 3 vezes por semana, para preservar os músculos enquanto você perde peso. Caminhar no dia a dia também conta. Comece no seu ritmo.','bot',false,null,'clinica'),
('conta_dados','faq','Conta e privacidade','baixa','Meus dados estão seguros?','Meus dados estão seguros?',array['dados','privacidade','lgpd','sigilo','segurança','seguranca']::text[],'Sim. A Homie é a responsável pelos seus dados de saúde, protegidos pela LGPD e pelo sigilo profissional, e usados só para o seu cuidado, com o seu consentimento. Parceiros que encaminharam você não têm acesso ao seu prontuário. Você pode pedir acesso, correção ou exclusão a qualquer momento [A DEFINIR: canal do encarregado de dados].','bot',false,null,'clinica'),
('conta_ia','faq','Conta e privacidade','baixa','Estou falando com um robô?','Estou falando com um robô?',array['robô','robo','ia','inteligência artificial','é uma pessoa','bot']::text[],'Sou o assistente digital da Homie: respondo dúvidas gerais e organizo seus check-ins. As decisões sobre o seu tratamento são sempre da equipe de saúde. Se quiser falar com uma pessoa da equipe, é só digitar *equipe*.','bot',false,null,'clinica'),
('m_boas_vindas','modelo','Jornada','alta','Boas-vindas após aprovação','Médico aprovou e a receita foi emitida.','{}'::text[],'Olá, {nome}! Seu plano de tratamento está pronto. Você vai usar {farmaco} {dose}, uma vez por semana, sempre no mesmo dia. A receita e o vídeo de aplicação seguem por aqui. Toda semana faremos um check-in rápido. Qualquer dúvida, é só chamar.','equipe',false,null,'clinica'),
('m_lembrete_checkin','modelo','Engajamento','alta','Lembrete de check-in','Check-in sem resposta há 2 dias.','{}'::text[],'Oi, {nome}! Passando para lembrar do seu check-in desta semana: leva 1 minuto e ajuda o médico a acompanhar sua evolução. É só digitar *check-in*.','equipe',false,null,'clinica'),
('m_reeng_1','modelo','Engajamento','alta','Reengajamento 1 (7 dias sem resposta)','7 dias sem resposta.','{}'::text[],'Oi, {nome}, tudo bem? Sentimos sua falta nos últimos dias. Como está o tratamento? Se algo estiver difícil (enjoo, rotina, aplicação), me conta que a gente te ajuda.','equipe',false,null,'clinica'),
('m_reeng_2','modelo','Engajamento','media','Reengajamento 2 (14 dias)','14 dias sem resposta ou 2 check-ins perdidos.','{}'::text[],'{nome}, notei que estamos sem notícias há duas semanas. Você conseguiu manter as aplicações? Se parou por algum motivo, sem problema: me diga o que aconteceu para o médico orientar o melhor jeito de retomar.','equipe',false,null,'clinica'),
('m_reeng_3','modelo','Engajamento','media','Reengajamento 3 (antes de ligação)','Mais de 30 dias ou sem resposta aos anteriores.','{}'::text[],'{nome}, nossa equipe gostaria de falar com você para entender como está o tratamento. Qual o melhor horário para uma ligação rápida?','equipe',false,null,'clinica'),
('m_parabens','modelo','Engajamento','media','Marco de perda de peso','Marcos de 5% e 10%.','{}'::text[],'Parabéns, {nome}! Você já reduziu {perda}% do seu peso inicial. Esse resultado faz diferença real na saúde. Continue com a proteína nas refeições e o treino de força: são eles que ajudam a manter o resultado.','equipe',false,null,'clinica'),
('m_nausea_acomp','modelo','Sintomas','alta','Acompanhamento de enjoo','Sintoma GI leve ou moderado no check-in.','{}'::text[],'Oi, {nome}. Vi que você teve enjoo nesta semana. Está melhorando? Lembre de comer porções menores, devagar, e evitar gordura. Se estiver atrapalhando muito a rotina, me avise que o médico pode ajustar o ritmo da dose.','equipe',true,null,'clinica'),
('m_manter_dose','modelo','Conduta','alta','Comunicar manutenção da dose','Médico decidiu manter o degrau.','{}'::text[],'{nome}, revisei seu acompanhamento. Vamos manter a dose de {dose} por mais algumas semanas, para seu corpo se adaptar. Na próxima revisão avaliamos o próximo passo.','equipe',true,null,'clinica'),
('m_subir_dose','modelo','Conduta','alta','Comunicar aumento de dose','Médico decidiu subir o degrau.','{}'::text[],'{nome}, você está tolerando bem o tratamento. A partir da próxima aplicação, a dose passa para {dose}. A nova receita segue por aqui. Se tiver enjoo forte ou dor na barriga, me avise.','equipe',true,null,'clinica'),
('m_reduzir_dose','modelo','Conduta','media','Comunicar redução de dose','Médico decidiu reduzir.','{}'::text[],'{nome}, pelo que você relatou, vamos voltar para {dose} por enquanto, para aliviar os sintomas. A nova receita segue por aqui. Me conte na próxima semana como você está.','equipe',true,null,'clinica'),
('m_suspender','modelo','Conduta','baixa','Orientar suspensão urgente','Sinal de alerta.','{}'::text[],'{nome}, pelo que você contou, *não aplique a próxima dose*. A equipe médica vai falar com você agora. Se piorar, procure o pronto-socorro ou ligue 192.','equipe',true,null,'clinica'),
('m_receita_enviada','modelo','Receita e entrega','alta','Receita enviada','Receita assinada.','{}'::text[],'{nome}, sua receita foi emitida e assinada digitalmente. Ela vale por 90 dias, pode ser usada na farmácia de sua escolha e fica retida na compra. {link}','equipe',false,null,'clinica'),
('m_receita_renovar','modelo','Receita e entrega','alta','Aviso de renovação de receita','10 dias antes do vencimento.','{}'::text[],'{nome}, sua receita vence em {data}. Para o médico renovar, faça o check-in desta semana (digite *check-in*).','equipe',false,null,'clinica'),
('m_sem_medicacao','modelo','Receita e entrega','media','Medicamento ainda não chegou','Paciente relata atraso na compra ou entrega.','{}'::text[],'{nome}, entendi que o medicamento ainda não chegou. Se a próxima aplicação for antes de você recebê-lo, me avise: a equipe médica orienta como ajustar o dia, sem prejuízo ao tratamento.','equipe',true,null,'clinica'),
('m_pagamento_pendente','modelo','Pagamento','media','Pagamento pendente','Cobrança em aberto.','{}'::text[],'Oi, {nome}! Seu pagamento ainda aparece como pendente. Você pode concluir pelo link seguro: {link}. Nunca pedimos dados de cartão pelo WhatsApp.','equipe',false,null,'direto'),
('m_pagamento_confirmado','modelo','Pagamento','media','Pagamento confirmado','Pagamento aprovado.','{}'::text[],'{nome}, recebemos seu pagamento. Obrigado! O próximo passo é {data}.','equipe',false,null,'direto'),
('m_presencial','modelo','Consulta','baixa','Agendar presencial','Presencial indicada ou pedida.','{}'::text[],'{nome}, o médico recomendou um atendimento presencial para avaliar melhor o seu caso. Me diga sua cidade e os melhores dias e horários que vamos te enviar as opções.','equipe',false,null,'clinica'),
('m_teleconsulta','modelo','Consulta','media','Convite para consulta por vídeo','Rota consulta síncrona.','{}'::text[],'{nome}, o médico gostaria de conversar com você por vídeo. Escolha um horário: {link}. A consulta leva cerca de 15 minutos e acontece aqui pelo celular.','equipe',false,null,'clinica'),
('m_nao_indicado','modelo','Consulta','baixa','Tratamento não indicado','Decisão: não elegível.','{}'::text[],'{nome}, o médico revisou sua avaliação com cuidado. Neste momento, o tratamento com medicação não é indicado para o seu caso, pelos critérios das diretrizes médicas. Podemos te ajudar com orientação de alimentação e atividade física. Quer saber mais?','equipe',true,null,'clinica'),
('m_psicologia','modelo','Multidisciplinar','media','Oferecer psicologia','Humor ≤ 4.','{}'::text[],'{nome}, percebi que esta semana não foi fácil. A equipe da Homie tem psicologia e acho que pode te ajudar. Quer que eu agende uma conversa?','equipe',true,null,'clinica'),
('m_nutricao','modelo','Multidisciplinar','media','Oferecer nutrição','Perda rápida, queda de cabelo ou dúvida alimentar.','{}'::text[],'{nome}, quer uma orientação individual de alimentação com a nossa nutrição? Ajuda bastante a ajustar as refeições ao seu dia a dia e a garantir a proteína.','equipe',false,null,'clinica'),
('m_devolver_assistente','modelo','Atendimento','alta','Encerrar atendimento humano','Fim do atendimento humano.','{}'::text[],'{nome}, fico à disposição! Vou te devolver ao assistente, que continua com seus check-ins. Se precisar da equipe, é só digitar *equipe*.','equipe',false,null,'clinica'),
('m_fora_horario','modelo','Atendimento','alta','Fora do horário','Mensagem fora do expediente.','{}'::text[],'Oi, {nome}! Recebemos sua mensagem. Nossa equipe responde [A DEFINIR: horário]. Se for urgente (dor forte, vômitos que não param, pele amarelada, desmaio), procure o pronto-socorro ou ligue 192.','equipe',false,null,'clinica'),
('m_pedir_info','modelo','Atendimento','alta','Pedir mais informações','Sintoma relatado sem detalhes.','{}'::text[],'{nome}, para te ajudar melhor, pode me contar: desde quando está acontecendo, a intensidade (de 0 a 10) e se piora com alguma coisa?','equipe',true,null,'clinica')
on conflict (id) do nothing;
