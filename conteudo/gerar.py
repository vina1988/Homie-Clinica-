# Fonte única das respostas prontas (FAQ + modelos). Gera respostas.json, que alimenta o banco (migration) e o console.
# status: todas nascem como "rascunho": o robô só usa o que a direção técnica aprovar no console.
# [A DEFINIR: ...] marca dado comercial ou operacional que ainda não existe (não inventar).
# escopo: "clinica" (vale para todos os pacientes), "direto" (pacientes da própria clínica) ou o código de um canal parceiro
# (ex.: "bolt"). Assunto comercial de parceiro (plano, pagamento, entrega do medicamento) é do parceiro: a clínica só orienta onde resolver.
import json
F=[]; M=[]
def faq(id,cat,vol,pergunta,chaves,texto,canal="bot",clinico=False,obs="",escopo="clinica"):
    F.append(dict(id=id,tipo="faq",categoria=cat,volume=vol,titulo=pergunta,pergunta=pergunta,palavras_chave=chaves,texto=texto,canal=canal,clinico=clinico,observacao=obs,escopo=escopo))
def mac(id,cat,vol,titulo,texto,quando,clinico=False,escopo="clinica"):
    M.append(dict(id=id,tipo="modelo",categoria=cat,volume=vol,titulo=titulo,pergunta=quando,palavras_chave=[],texto=texto,canal="equipe",clinico=clinico,observacao="",escopo=escopo))
ALERTA="Se tiver dor forte na barriga, vômitos que não param, pele ou olhos amarelados, desmaio ou alteração súbita da visão, procure o pronto-socorro ou ligue 192 e nos avise."

# ---------- SINTOMAS E EFEITOS (volume alto nas primeiras 8 semanas e a cada subida de dose) ----------
faq("sint_nausea","Sintomas e efeitos","alta","Estou com enjoo. É normal?",["enjoo","enjoada","enjoado","nausea","náusea","ânsia","ansia"],
 "O enjoo é o efeito mais comum, principalmente nas primeiras semanas e logo depois de subir a dose, e costuma melhorar com o tempo. O que ajuda:\n• comer porções menores e parar ao sentir saciedade\n• evitar frituras, gordura e comer muito rápido\n• beber água ao longo do dia, em goles\n\nVou registrar para a equipe acompanhar. "+ALERTA,clinico=True)
faq("sint_constipacao","Sintomas e efeitos","alta","Estou com intestino preso",["intestino preso","prisão de ventre","prisao de ventre","constipação","constipacao","não consigo evacuar"],
 "Intestino preso é comum com esse tipo de medicação. O que ajuda:\n• aumentar fibras (frutas com casca, verduras, aveia, feijão)\n• beber mais água (cerca de 2 litros por dia, se não houver restrição)\n• caminhar ou se movimentar todos os dias\n\nSe passar de 3 dias sem evacuar ou vier com dor forte, me avise para a equipe avaliar.",clinico=True)
faq("sint_diarreia","Sintomas e efeitos","media","Estou com diarreia",["diarreia","diarréia","intestino solto","evacuando muito"],
 "Diarreia leve pode acontecer, principalmente no início. Beba bastante líquido (água, soro caseiro ou de farmácia) e prefira alimentos leves. Se durar mais de 2 dias, tiver sangue, febre ou muita fraqueza, me avise que a equipe vai te orientar.",clinico=True)
faq("sint_vomito","Sintomas e efeitos","media","Vomitei, o que faço?",["vomitei","vômito","vomito","vomitando"],
 "Um episódio isolado de vômito pode acontecer. Faça pausas na alimentação, beba líquidos aos poucos e volte a comer em porções pequenas.\n\nSe os vômitos não pararem, se não conseguir beber água ou se sentir muito fraco(a), *não aplique a próxima dose* e me avise: a equipe precisa te avaliar. "+ALERTA,clinico=True)
faq("sint_azia","Sintomas e efeitos","media","Estou com azia ou refluxo",["azia","refluxo","queimação","queimacao","arroto"],
 "Azia e refluxo podem aparecer porque o estômago esvazia mais devagar. Ajuda: refeições menores, evitar deitar logo após comer, reduzir café, álcool, frituras e alimentos muito ácidos. Se for frequente, me avise para a equipe avaliar.",clinico=True)
faq("sint_cansaco","Sintomas e efeitos","media","Estou cansado(a) ou com tontura",["cansaço","cansaco","fraqueza","tontura","tonto","tonta","sem energia"],
 "Cansaço e tontura podem estar ligados a comer e beber pouco. Tente manter refeições regulares com proteína e beber água ao longo do dia. Se você usa remédio para diabetes, meça a glicemia se tiver.\n\nSe a tontura for forte, vier com suor frio, desmaio ou palpitação, procure atendimento e me avise.",clinico=True)
faq("sint_cabelo","Sintomas e efeitos","baixa","Meu cabelo está caindo",["cabelo caindo","queda de cabelo","cabelo"],
 "A queda de cabelo pode acontecer quando a perda de peso é rápida ou a alimentação tem pouca proteína, e costuma ser temporária. Garanta proteína em todas as refeições. Vou registrar para a equipe e a nutrição avaliarem no seu próximo acompanhamento.",clinico=True)
faq("sint_local","Sintomas e efeitos","baixa","O local da aplicação ficou vermelho",["vermelho","coceira","caroço","caroco","local da aplicação","inchado"],
 "Vermelhidão ou coceira leve no local costuma passar em poucos dias. Faça rodízio dos locais (barriga, coxa, braço) a cada aplicação. Se ficar muito inchado, quente, doloroso ou com secreção, me avise.",clinico=True)
faq("sint_fome","Sintomas e efeitos","media","Não estou sentindo fome nenhuma",["sem fome","não tenho fome","nao tenho fome","não consigo comer","esqueço de comer"],
 "Menos fome é esperado, mas é importante não ficar sem comer: o corpo precisa de proteína para preservar os músculos. Faça pelo menos 3 refeições pequenas com uma fonte de proteína (ovo, frango, peixe, carne, iogurte, feijão). Se estiver difícil comer qualquer coisa, me avise.",clinico=True)
faq("sint_humor","Sintomas e efeitos","baixa","Estou me sentindo triste ou ansioso(a)",["triste","ansioso","ansiosa","desanimado","desanimada","deprimido","deprimida"],
 "Obrigado por contar. Mudanças no humor merecem atenção e fazem parte do cuidado. Vou pedir para a equipe falar com você; temos acompanhamento psicológico no programa.\n\nSe estiver em sofrimento intenso ou pensando em se machucar, ligue para o CVV no 188 (24 horas) ou procure o pronto-socorro.",canal="equipe",clinico=True,obs="Sempre gera tarefa para a equipe; ideação passa pela triagem de alerta antes.")
faq("sint_alerta","Sintomas e efeitos","baixa","Quais sinais exigem procurar atendimento?",["quando procurar","sinal de alerta","emergência","emergencia","pronto socorro"],
 "Procure o pronto-socorro ou ligue 192 se tiver:\n• dor forte na barriga, que pode ir para as costas\n• vômitos que não param ou não conseguir beber água\n• pele ou olhos amarelados\n• alteração súbita da visão\n• desmaio, falta de ar ou dor no peito\n• inchaço no rosto ou na garganta\n\nNesses casos, não aplique a próxima dose e nos avise.",clinico=True)

# ---------- MEDICAÇÃO E APLICAÇÃO ----------
faq("med_esqueci","Medicação e aplicação","alta","Esqueci de aplicar a dose. E agora?",["esqueci","esqueci de aplicar","perdi a dose","atrasei","não apliquei","nao apliquei"],
 "Sem problema, acontece. A regra depende do remédio:\n• *semaglutida*: se passaram até 5 dias do dia certo, aplique assim que lembrar; se passaram mais de 5 dias, pule essa dose e aplique a próxima no dia normal\n• *tirzepatida*: se passaram até 4 dias, aplique assim que lembrar; se passaram mais de 4 dias, pule e siga no dia normal\n\nNunca aplique duas doses para compensar. Se ficou 2 semanas ou mais sem aplicar, fale com a equipe antes de voltar.",clinico=True,obs="Conferir com a bula de cada produto dispensado (genéricos e similares podem diferir).")
faq("med_como_aplicar","Medicação e aplicação","alta","Como aplico a caneta?",["como aplicar","aplicação","aplicacao","caneta","agulha","injeção","injecao"],
 "A aplicação é embaixo da pele, uma vez por semana, no mesmo dia da semana:\n1. Lave as mãos e confira a dose na caneta\n2. Escolha o local: barriga (a 5 cm do umbigo), coxa ou parte de trás do braço\n3. Aplique conforme o folheto da sua caneta e segure pelo tempo indicado\n4. Troque o local a cada semana\n\nSe quiser, envio o vídeo de aplicação [A DEFINIR: link do vídeo oficial]. Dúvida na hora? Me chame.",clinico=True)
faq("med_horario","Medicação e aplicação","media","Posso aplicar em qualquer horário?",["horário","horario","que hora","antes ou depois de comer","jejum"],
 "Pode aplicar em qualquer horário do dia, com ou sem comida. O importante é manter o mesmo dia da semana. Se precisar mudar o dia, fale com a equipe para orientarmos o intervalo.",clinico=True)
faq("med_conservar","Medicação e aplicação","media","Como guardo a caneta?",["guardar","geladeira","conservar","temperatura","viagem","calor"],
 "Antes do primeiro uso, guarde a caneta na geladeira (2 a 8 °C), longe do congelador, e nunca congele. Depois de começar a usar, o tempo que ela pode ficar fora da geladeira muda conforme a caneta: confira o folheto do seu produto. Não deixe no carro, no sol ou perto de fonte de calor. Em viagem, leve na bagagem de mão, de preferência em bolsa térmica.",clinico=True,obs="Prazos fora da geladeira variam por produto: manter a orientação genérica + folheto.")
faq("med_alcool","Medicação e aplicação","media","Posso beber álcool?",["álcool","alcool","cerveja","vinho","beber","bebida"],
 "O álcool pode piorar enjoo, azia e hipoglicemia (em quem usa remédios para diabetes), além de somar calorias. Se for beber, prefira pouca quantidade, junto com comida, e beba água. Para quem tem histórico de pancreatite ou problema no fígado, o ideal é evitar.",clinico=True)
faq("med_outros_remedios","Medicação e aplicação","media","Posso tomar com meus outros remédios?",["outros remédios","outros remedios","interação","interacao","anticoncepcional","remédio de pressão","insulina"],
 "Na maioria dos casos, sim, mas cada situação precisa ser avaliada pelo médico. Me diga quais remédios você usa (nome e dose) que eu repasso para a equipe médica. Atenção: quem usa insulina ou remédio para diabetes pode precisar de ajuste; e anticoncepcional oral pode ter a absorção alterada com a tirzepatida, por isso fale com o médico.",canal="equipe",clinico=True,obs="Sempre revisão médica individual.")
faq("med_quando_efeito","Medicação e aplicação","alta","Quando vou começar a ver resultado?",["quando faz efeito","resultado","não estou emagrecendo","nao estou emagrecendo","demora","quanto vou perder"],
 "As primeiras semanas são de adaptação, com doses baixas para o corpo se acostumar; a perda de peso costuma ficar mais clara depois que a dose sobe, ao longo dos primeiros 2 a 3 meses. Cada pessoa responde de um jeito. O check-in semanal ajuda o médico a ajustar o plano no momento certo.",clinico=True)
faq("med_aumentar_dose","Medicação e aplicação","alta","Quando a dose vai aumentar?",["aumentar a dose","subir a dose","próxima dose","proxima dose","dose maior"],
 "A dose sobe aos poucos, em geral a cada 4 semanas, conforme você tolera e responde. Quem decide é o médico, a partir dos seus check-ins. Não aumente por conta própria: quando for a hora, você recebe a orientação e a receita por aqui.",clinico=True)
faq("med_parar","Medicação e aplicação","media","Posso parar o tratamento?",["parar","quero parar","desistir","interromper","suspender"],
 "Você pode decidir parar, mas recomendamos conversar antes com a equipe: ao interromper, o peso costuma voltar se o plano não for ajustado, e às vezes um efeito incômodo tem solução. Quer que eu peça para alguém da equipe falar com você?",canal="equipe",clinico=True,obs="Risco de abandono: gera tarefa de retenção.")
faq("med_gravidez","Medicação e aplicação","baixa","Posso usar se quiser engravidar?",["grávida","gravida","engravidar","gravidez","amamentando","amamentar"],
 "Esses remédios não devem ser usados na gravidez nem na amamentação. Se você está grávida, acha que pode estar ou planeja engravidar, *não aplique a próxima dose* e me avise agora para a equipe médica orientar a suspensão com segurança.",canal="equipe",clinico=True)
faq("med_generico","Medicação e aplicação","media","Qual é a diferença entre as canetas e marcas?",["marca","genérico","generico","ozivy","ozempic","wegovy","mounjaro","diferença"],
 "A escolha do medicamento e da dose é sempre do médico, depois da avaliação, considerando sua saúde e seus objetivos. Se tiver dúvida sobre o medicamento indicado para você, posso pedir para a equipe médica explicar.",canal="equipe",clinico=True,obs="Não comparar marcas pelo robô.")

# ---------- CONSULTA, MÉDICO E RECEITA ----------
faq("cons_como_funciona","Consulta e receita","alta","Como funciona a avaliação médica?",["como funciona","avaliação","avaliacao","consulta","médico","medico"],
 "Funciona assim:\n1. Você responde o questionário de saúde\n2. Um médico revisa suas respostas; em alguns casos pede mais informações ou uma consulta por vídeo\n3. Se houver indicação, o médico monta seu plano e a receita\n\nPreencher o questionário não garante a prescrição: a decisão é sempre médica. Você também pode pedir atendimento presencial quando quiser.")
faq("cons_prazo","Consulta e receita","alta","Quanto tempo demora a resposta do médico?",["quanto tempo","demora","prazo","resposta do médico","quando vou ter resposta"],
 "A revisão médica é feita em até [A DEFINIR: prazo, ex.: 24 h úteis]. Se o médico precisar de mais informações ou de uma consulta por vídeo, você recebe as opções por aqui.")
faq("cons_presencial","Consulta e receita","baixa","Posso ter consulta presencial?",["presencial","pessoalmente","consultório","consultorio"],
 "Sim. Você pode pedir atendimento presencial sempre que quiser, e o médico também pode indicá-lo. Me diga sua cidade que eu verifico as opções para você.",canal="equipe")
faq("cons_receita","Consulta e receita","alta","Como recebo a receita?",["receita","prescrição","prescricao","receita digital"],
 "A receita é digital, assinada pelo médico, e chega por aqui [A DEFINIR: e por e-mail?]. Ela vale por 90 dias, pode ser usada na farmácia de sua escolha e fica retida lá na hora da compra. Antes de vencer, o médico revisa seu acompanhamento para renovar.")
faq("cons_renovar","Consulta e receita","media","Minha receita vai vencer",["renovar","receita vencida","vencer","venceu"],
 "Vou avisar a equipe médica para revisar seu acompanhamento e renovar a receita. Para isso, é importante o seu check-in estar em dia. Faça agora, se ainda não fez esta semana.")
faq("cons_falar_medico","Consulta e receita","media","Quero falar com o médico",["falar com o médico","falar com medico","médico responsável","atendente","humano","pessoa"],
 "Claro. Vou chamar a equipe e alguém responde por aqui em até [A DEFINIR: prazo de resposta humana]. Se for urgente (dor forte, vômitos que não param, pele amarelada, desmaio), procure o pronto-socorro ou ligue 192.")
faq("cons_exames","Consulta e receita","media","Preciso fazer exames?",["exame","exames","exame de sangue","laboratório"],
 "Alguns exames ajudam o médico a montar e acompanhar seu tratamento com segurança (por exemplo, glicemia, função renal e outros, conforme o caso). Se o médico pedir, a guia chega por aqui. Se você já tem exames recentes, pode enviar a foto ou o PDF nesta conversa.")

# ---------- PAGAMENTO E PLANO (direto: cobrança da própria clínica) ----------
faq("pag_preco","Pagamento e plano","alta","Quanto custa?",["preço","preco","valor","quanto custa","custo"],
 "[A DEFINIR: valores da consulta e do acompanhamento na clínica]. O valor aparece antes de você contratar. Lembrando: contratar o acompanhamento não garante a prescrição de medicamento; isso depende da avaliação médica.",escopo="direto")
faq("pag_formas","Pagamento e plano","alta","Quais as formas de pagamento?",["forma de pagamento","pix","cartão","cartao","boleto","parcelar","parcela"],
 "[A DEFINIR: formas aceitas (Pix, cartão, parcelamento)]. O pagamento é feito pelo link seguro [A DEFINIR: link]. Nunca pedimos senha ou dados de cartão pelo WhatsApp.",escopo="direto")
faq("pag_assinatura","Pagamento e plano","media","É assinatura? Vou ser cobrado todo mês?",["assinatura","mensalidade","cobrança mensal","cobrado todo mês","recorrente"],
 "[A DEFINIR: modelo de cobrança da clínica (por consulta ou acompanhamento mensal) e como funciona a renovação].",escopo="direto")
faq("pag_reembolso","Pagamento e plano","media","Se o médico não indicar o tratamento, tenho reembolso?",["reembolso","devolução","devolucao","estorno","dinheiro de volta","não indicado"],
 "[A DEFINIR: política de reembolso quando não há indicação médica e prazo de estorno]. Se precisar, posso abrir uma solicitação com o suporte agora.",canal="equipe",escopo="direto")
faq("pag_cancelar","Pagamento e plano","media","Como cancelo?",["cancelar","cancelamento","desistir do plano"],
 "[A DEFINIR: política de cancelamento e arrependimento]. Antes de cancelar, se o motivo for algum efeito ou dificuldade com o tratamento, posso chamar a equipe para ajudar. Quer que eu abra a solicitação de cancelamento?",canal="equipe",obs="Código de Defesa do Consumidor: direito de arrependimento em 7 dias para contratação a distância (art. 49). Validar com o jurídico.",escopo="direto")
faq("pag_nota","Pagamento e plano","baixa","Preciso de nota fiscal ou recibo",["nota fiscal","recibo","comprovante","reembolso do plano de saúde"],
 "[A DEFINIR: como emitir nota/recibo]. Para pedir reembolso ao seu plano de saúde, a nota da consulta pode ajudar; cada operadora tem regras próprias.",escopo="direto")
faq("pag_falhou","Pagamento e plano","media","Meu pagamento não foi aprovado",["pagamento recusado","não aprovado","nao aprovado","deu erro","cartão recusado"],
 "Isso pode acontecer por limite, dados digitados ou bloqueio do banco. Tente de novo pelo link [A DEFINIR: link] ou use outra forma de pagamento. Se o problema continuar, me avise que o suporte verifica.",escopo="direto")

# ---------- MEDICAMENTO: COMPRA E ENTREGA ----------
# A clínica não vende nem entrega medicamento e não indica farmácia (Res. CFM 2.299/2021; Código de Ética Médica, art. 68).
faq("ent_onde_comprar","Medicamento: compra e entrega","alta","Onde compro o medicamento?",["onde comprar","onde compro","qual farmácia","qual farmacia","comprar o remédio","comprar o remedio","farmácia","farmacia"],
 "A receita é sua e pode ser usada na farmácia de sua escolha, presencial ou on-line. Como esse tipo de medicamento tem a receita retida, leve ou envie a receita digital no momento da compra. A clínica não vende medicamentos.",obs="Não citar farmácia específica.")
faq("ent_entrega_direto","Medicamento: compra e entrega","media","Qual o prazo de entrega do remédio?",["prazo de entrega","quando chega","entrega","rastreio","rastrear","pedido","frete","não chegou","nao chegou"],
 "Prazo, frete e rastreio são combinados com a farmácia onde você comprou. Se a entrega atrasar e a sua próxima aplicação estiver chegando, me avise: a equipe médica orienta como ajustar o dia, sem prejuízo ao tratamento.",escopo="direto")
faq("ent_temperatura","Medicamento: compra e entrega","media","O remédio chegou quente / a embalagem estava aberta",["chegou quente","gelo derreteu","embalagem aberta","chegou violado","danificado"],
 "Não use a caneta por enquanto. Guarde-a na geladeira e me envie uma foto da embalagem e do que veio dentro: a equipe avalia se é seguro usar. A troca é feita com a farmácia onde você comprou.",canal="equipe",clinico=True)

# ---------- PARCEIRO BOLT MED (escopo "bolt"): assuntos comerciais são do parceiro ----------
faq("bolt_plano","Parceiro","alta","Dúvidas de plano, pagamento ou cancelamento (Bolt Med)",["preço","preco","valor","quanto custa","pagamento","pagar","pix","cartão","cartao","boleto","assinatura","mensalidade","cancelar","cancelamento","reembolso","estorno","nota fiscal","cobrança","cobranca","plano"],
 "Plano, pagamento, cancelamento e reembolso são tratados pela Bolt Med, onde você contratou: [A DEFINIR: canal de atendimento da Bolt Med]. A Homie é a clínica que cuida do seu acompanhamento de saúde: dúvidas sobre sintomas, medicação, receita e consultas são comigo.",obs="Depende do contrato de parceria (quem cobra a consulta do paciente e o canal de atendimento do parceiro).",escopo="bolt")
faq("bolt_entrega","Parceiro","alta","Onde está meu pedido? (Bolt Med)",["prazo de entrega","quando chega","entrega","rastreio","rastrear","pedido","frete","não chegou","nao chegou"],
 "Se você comprou o medicamento por meio da Bolt Med, prazo, rastreio e entrega são tratados por ela: [A DEFINIR: canal de atendimento da Bolt Med]. Se a entrega atrasar e a sua próxima aplicação estiver chegando, me avise: a equipe médica orienta como ajustar o dia.",obs="Depende do contrato de parceria.",escopo="bolt")

# ---------- CONTA, PRIVACIDADE E PROGRAMA ----------
faq("prog_inclui","Programa e acompanhamento","alta","O que está incluído no programa?",["o que inclui","incluso","programa","acompanhamento","nutricionista","psicólogo","psicologo"],
 "A Homie faz o acompanhamento contínuo da obesidade com equipe multiprofissional: avaliação e seguimento médico, check-in semanal por aqui e, conforme o seu plano de cuidado, enfermagem, nutrição, psicologia e educação física [A DEFINIR: o que cada modalidade de acompanhamento inclui].")
faq("prog_checkin","Programa e acompanhamento","alta","Para que serve o check-in semanal?",["check-in","checkin","questionário semanal","por que responder"],
 "O check-in leva 1 minuto e mostra ao médico seu peso, a dose aplicada, os sintomas e o humor. Com isso, ele decide o momento certo de ajustar a dose e percebe cedo qualquer problema. Para fazer agora, digite *check-in*.")
faq("prog_alimentacao","Programa e acompanhamento","media","O que devo comer?",["o que comer","dieta","alimentação","alimentacao","cardápio","cardapio","proteína","proteina"],
 "O básico que mais ajuda durante o tratamento:\n• proteína em todas as refeições (ovo, frango, peixe, carne, iogurte, feijão)\n• verduras e legumes\n• porções menores, comendo devagar\n• água ao longo do dia\n\nSeu plano de alimentação está em *menu > Meu plano*. Para orientação individual, posso agendar com a nutrição.")
faq("prog_exercicio","Programa e acompanhamento","media","Preciso fazer exercício?",["exercício","exercicio","academia","musculação","musculacao","treino","caminhada"],
 "Sim, ajuda muito, principalmente o treino de força (musculação ou exercícios com o peso do corpo) 2 a 3 vezes por semana, para preservar os músculos enquanto você perde peso. Caminhar no dia a dia também conta. Comece no seu ritmo.")
faq("conta_dados","Conta e privacidade","baixa","Meus dados estão seguros?",["dados","privacidade","lgpd","sigilo","segurança","seguranca"],
 "Sim. A Homie é a responsável pelos seus dados de saúde, protegidos pela LGPD e pelo sigilo profissional, e usados só para o seu cuidado, com o seu consentimento. Parceiros que encaminharam você não têm acesso ao seu prontuário. Você pode pedir acesso, correção ou exclusão a qualquer momento [A DEFINIR: canal do encarregado de dados].")
faq("conta_ia","Conta e privacidade","baixa","Estou falando com um robô?",["robô","robo","ia","inteligência artificial","é uma pessoa","bot"],
 "Sou o assistente digital da Homie: respondo dúvidas gerais e organizo seus check-ins. As decisões sobre o seu tratamento são sempre da equipe de saúde. Se quiser falar com uma pessoa da equipe, é só digitar *equipe*.")

# ---------- MODELOS PARA A EQUIPE (variáveis: {nome} {farmaco} {dose} {data} {link}) ----------
mac("m_boas_vindas","Jornada","alta","Boas-vindas após aprovação","Olá, {nome}! Seu plano de tratamento está pronto. Você vai usar {farmaco} {dose}, uma vez por semana, sempre no mesmo dia. A receita e o vídeo de aplicação seguem por aqui. Toda semana faremos um check-in rápido. Qualquer dúvida, é só chamar.","Médico aprovou e a receita foi emitida.")
mac("m_lembrete_checkin","Engajamento","alta","Lembrete de check-in","Oi, {nome}! Passando para lembrar do seu check-in desta semana: leva 1 minuto e ajuda o médico a acompanhar sua evolução. É só digitar *check-in*.","Check-in sem resposta há 2 dias.")
mac("m_reeng_1","Engajamento","alta","Reengajamento 1 (7 dias sem resposta)","Oi, {nome}, tudo bem? Sentimos sua falta nos últimos dias. Como está o tratamento? Se algo estiver difícil (enjoo, rotina, aplicação), me conta que a gente te ajuda.","7 dias sem resposta.")
mac("m_reeng_2","Engajamento","media","Reengajamento 2 (14 dias)","{nome}, notei que estamos sem notícias há duas semanas. Você conseguiu manter as aplicações? Se parou por algum motivo, sem problema: me diga o que aconteceu para o médico orientar o melhor jeito de retomar.","14 dias sem resposta ou 2 check-ins perdidos.")
mac("m_reeng_3","Engajamento","media","Reengajamento 3 (antes de ligação)","{nome}, nossa equipe gostaria de falar com você para entender como está o tratamento. Qual o melhor horário para uma ligação rápida?","Mais de 30 dias ou sem resposta aos anteriores.")
mac("m_parabens","Engajamento","media","Marco de perda de peso","Parabéns, {nome}! Você já reduziu {perda}% do seu peso inicial. Esse resultado faz diferença real na saúde. Continue com a proteína nas refeições e o treino de força: são eles que ajudam a manter o resultado.","Marcos de 5% e 10%.")
mac("m_nausea_acomp","Sintomas","alta","Acompanhamento de enjoo","Oi, {nome}. Vi que você teve enjoo nesta semana. Está melhorando? Lembre de comer porções menores, devagar, e evitar gordura. Se estiver atrapalhando muito a rotina, me avise que o médico pode ajustar o ritmo da dose.","Sintoma GI leve ou moderado no check-in.",clinico=True)
mac("m_manter_dose","Conduta","alta","Comunicar manutenção da dose","{nome}, revisei seu acompanhamento. Vamos manter a dose de {dose} por mais algumas semanas, para seu corpo se adaptar. Na próxima revisão avaliamos o próximo passo.","Médico decidiu manter o degrau.",clinico=True)
mac("m_subir_dose","Conduta","alta","Comunicar aumento de dose","{nome}, você está tolerando bem o tratamento. A partir da próxima aplicação, a dose passa para {dose}. A nova receita segue por aqui. Se tiver enjoo forte ou dor na barriga, me avise.","Médico decidiu subir o degrau.",clinico=True)
mac("m_reduzir_dose","Conduta","media","Comunicar redução de dose","{nome}, pelo que você relatou, vamos voltar para {dose} por enquanto, para aliviar os sintomas. A nova receita segue por aqui. Me conte na próxima semana como você está.","Médico decidiu reduzir.",clinico=True)
mac("m_suspender","Conduta","baixa","Orientar suspensão urgente","{nome}, pelo que você contou, *não aplique a próxima dose*. A equipe médica vai falar com você agora. Se piorar, procure o pronto-socorro ou ligue 192.","Sinal de alerta.",clinico=True)
mac("m_receita_enviada","Receita e entrega","alta","Receita enviada","{nome}, sua receita foi emitida e assinada digitalmente. Ela vale por 90 dias, pode ser usada na farmácia de sua escolha e fica retida na compra. {link}","Receita assinada.")
mac("m_receita_renovar","Receita e entrega","alta","Aviso de renovação de receita","{nome}, sua receita vence em {data}. Para o médico renovar, faça o check-in desta semana (digite *check-in*).","10 dias antes do vencimento.")
mac("m_sem_medicacao","Receita e entrega","media","Medicamento ainda não chegou","{nome}, entendi que o medicamento ainda não chegou. Se a próxima aplicação for antes de você recebê-lo, me avise: a equipe médica orienta como ajustar o dia, sem prejuízo ao tratamento.","Paciente relata atraso na compra ou entrega.",clinico=True)
mac("m_pagamento_pendente","Pagamento","media","Pagamento pendente","Oi, {nome}! Seu pagamento ainda aparece como pendente. Você pode concluir pelo link seguro: {link}. Nunca pedimos dados de cartão pelo WhatsApp.","Cobrança em aberto.",escopo="direto")
mac("m_pagamento_confirmado","Pagamento","media","Pagamento confirmado","{nome}, recebemos seu pagamento. Obrigado! O próximo passo é {data}.","Pagamento aprovado.",escopo="direto")
mac("m_presencial","Consulta","baixa","Agendar presencial","{nome}, o médico recomendou um atendimento presencial para avaliar melhor o seu caso. Me diga sua cidade e os melhores dias e horários que vamos te enviar as opções.","Presencial indicada ou pedida.")
mac("m_teleconsulta","Consulta","media","Convite para consulta por vídeo","{nome}, o médico gostaria de conversar com você por vídeo. Escolha um horário: {link}. A consulta leva cerca de 15 minutos e acontece aqui pelo celular.","Rota consulta síncrona.")
mac("m_nao_indicado","Consulta","baixa","Tratamento não indicado","{nome}, o médico revisou sua avaliação com cuidado. Neste momento, o tratamento com medicação não é indicado para o seu caso, pelos critérios das diretrizes médicas. Podemos te ajudar com orientação de alimentação e atividade física. Quer saber mais?","Decisão: não elegível.",clinico=True)
mac("m_psicologia","Multidisciplinar","media","Oferecer psicologia","{nome}, percebi que esta semana não foi fácil. A equipe da Homie tem psicologia e acho que pode te ajudar. Quer que eu agende uma conversa?","Humor ≤ 4.",clinico=True)
mac("m_nutricao","Multidisciplinar","media","Oferecer nutrição","{nome}, quer uma orientação individual de alimentação com a nossa nutrição? Ajuda bastante a ajustar as refeições ao seu dia a dia e a garantir a proteína.","Perda rápida, queda de cabelo ou dúvida alimentar.")
mac("m_devolver_assistente","Atendimento","alta","Encerrar atendimento humano","{nome}, fico à disposição! Vou te devolver ao assistente, que continua com seus check-ins. Se precisar da equipe, é só digitar *equipe*.","Fim do atendimento humano.")
mac("m_fora_horario","Atendimento","alta","Fora do horário","Oi, {nome}! Recebemos sua mensagem. Nossa equipe responde [A DEFINIR: horário]. Se for urgente (dor forte, vômitos que não param, pele amarelada, desmaio), procure o pronto-socorro ou ligue 192.","Mensagem fora do expediente.")
mac("m_pedir_info","Atendimento","alta","Pedir mais informações","{nome}, para te ajudar melhor, pode me contar: desde quando está acontecendo, a intensidade (de 0 a 10) e se piora com alguma coisa?","Sintoma relatado sem detalhes.",clinico=True)

for x in F+M: x["status"]="rascunho"; x["pendencias"]= x["texto"].count("[A DEFINIR")
json.dump(F+M, open("respostas.json","w"), ensure_ascii=False, indent=1)
print(len(F),"FAQs,",len(M),"modelos; com pendências:",sum(1 for x in F+M if x["pendencias"]))
