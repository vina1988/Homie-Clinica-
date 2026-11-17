# Cronograma e versões

Atualizado em 17/11/2026. Alinhado ao plano da operação: recrutamento (16 a 22/11), treinamento e testes (23 a 29/11), piloto (30/11 a 6/12), lançamento com limite de volume (7 a 20/12), plantão nas festas e escala em janeiro.

Cada versão tem um critério de saída: só avança quando ele é cumprido.

| Versão | Janela | Foco | Critério de saída |
|---|---|---|---|
| v0.1 ✅ | 17/11 | Fundação: motor N0–N8, WhatsApp, fila, console, teleconsulta, agendador, conformidade | Testes do motor passando |
| v0.2 ✅ | 17/11 | Entrada pelo site; Lei 14.510 no lugar da regra dos 180 dias; cronograma | Testes passando; contrato do site publicado |
| v0.9 🟡 | 17/11 | Homie: nome e dados da clínica por configuração; origem do paciente (direto ou parceiro) com filtro no console e segredo por parceiro; FAQs e modelos por escopo (clínica, direto, parceiro) sem conteúdo comercial do parceiro e sem indicar farmácia; equipe multiprofissional com registro no conselho por papel, escrita só na própria área, TCLE de telenutrição e arquivo sigiloso da psicologia | Aguarda migrations 0007–0013 e deploy |
| v0.8 🟡 | 17/11 | Prescrição: coleta de CPF, nascimento, endereço (CEP via ViaCEP) e tabagismo pelo WhatsApp; catálogo de apresentações por degrau com bloqueio de caneta incompatível e de uso fora da bula (política); pacote na ordem do Memed/Mevo; registro da receita emitida (código, link, SNCR) e envio pelo WhatsApp da clínica; a plataforma não emite receita | Aguarda migrations 0007–0011 e conferência das apresentações pela direção técnica |
| v0.7 🟡 | 17/11 | Prontuário: arquivos em armazenamento privado (exames, fotos) recebidos pelo WhatsApp ou console; histórico de saúde estruturado a partir da triagem (com CID); exames extraídos por IA com conferência humana e alertas (lipase, HbA1c, TFG, beta-hCG…); guarda sem exclusão física (Lei 13.787/2018) e bloqueio a pedido do titular; fotos de progresso com consentimento específico; foto da balança lida por IA para verificar o peso | Aguarda migrations 0007–0010 e publicação das funções |
| v0.6 🟡 | 17/11 | Respostas prontas: 47 FAQs (sintomas, medicação, consulta e receita, pagamento, entrega, programa, privacidade) e 25 modelos para a equipe, por volume; robô responde só FAQ aprovada e sem pendências, com botão "Ajudou" e tarefa para conteúdo clínico; tela de edição e aprovação; seletor de respostas com variáveis na conversa | Aguarda migrations 0007–0009 e preenchimento dos [A DEFINIR] |
| v0.5 🟡 | 17/11 | Parecer de seguimento: motor por bula e ABESO 2026 sugere a conduta (subir, manter, reduzir, reiniciar, resgatar, trocar, manutenção, suspender); IA interpreta respostas e mensagens com trava no motor; decisão médica assinada com concordância (CFM 2.454/2026); receita em rascunho ao mudar dose | Aguarda migrations 0007–0008, chave da IA e publicação das funções |
| v0.4 🟡 | 17/11 | Console com menu lateral (Início, Tarefas, Pacientes, Kanban, Alertas, Reengajamento, Simulador); ficha com gráfico de peso × dose × sintomas e humor; intensidade do sintoma no check-in; alertas de reganho, perda rápida e sintoma persistente | Aguarda aplicar migration 0007 e publicar funções |
| v0.3-kanban ✅ | 17/11 | Kanban do funil: fase de tratamento × estágio de engajamento, próxima melhor ação, reengajar, pausar/encerrar com motivo e auditoria | Testado na função real |
| v0.2.1 ✅ | 17/11 | Protótipo navegável: banco no ar, função `prototipo` publicada, menu do app (9 módulos), página de simulação site + celular + painel | Jornada ponta a ponta testada no banco real |
| v0.3 | 18 a 22/11 | Infraestrutura no ar | Banco criado e migrado; funções publicadas; repositório no GitHub; console hospedado; número de teste da Meta respondendo; templates enviados para aprovação |
| v0.4 | 23 a 29/11 | Calibração clínica e testes | 30 casos sintéticos revisados por 3 médicos; concordância médico × motor ≥ 90% nas rotas; termos revisados pelo jurídico; schema real do site mapeado; plataforma de prescrição escolhida |
| v1.0 Piloto | 30/11 a 6/12 | 50 a 100 pacientes reais, número oficial verificado | SLA de revisão cumprido em ≥ 95%; zero urgência sem resposta em 15 min; nenhuma receita sem consentimento |
| v1.1 Lançamento controlado | 7 a 20/12 | Limite diário de entradas, painel de capacidade, alertas de SLA (Slack ou e-mail), fluxo VigiMed | Fila sem estouro por 5 dias seguidos; check-in semanal respondido por ≥ 70% |
| v1.2 Festas | 21/12 a 4/1 | Escala de plantão, mensagens de feriado, urgência com rota de backup | Plantão coberto todos os dias |
| v1.3 Escala | Janeiro de 2027 | Jornadas próprias de nutrição, psicologia e educação física; upload de exames com extração assistida; integração com prescrição e farmácia | Plano multidisciplinar ativo em 100% dos pacientes em tratamento |
| v1.4 Retenção | Fevereiro de 2027 | Painel de coorte (persistência em 3, 6 e 12 meses), reengajamento segmentado, manutenção (B8) completa | Persistência em 3 meses medida e com meta definida |
| v2.0 | 1º semestre de 2027 | Prontuário certificado integrado, canal B2B (empresas e corretoras), dados anonimizados para pesquisa clínica (com comitê de ética), preparação para América Latina (espanhol e regras por país) | Definido no planejamento de janeiro |

## Itens por versão

### v0.3 · Infraestrutura (18 a 22/11)
- [x] Criar o projeto Supabase (`bxtyexmhaitxpvhkloeh`, sa-east-1) e aplicar as 3 migrations (17/11)
- [x] Advisor de segurança sem alertas; travas de receita, auditoria e imutabilidade testadas no banco (17/11)
- [x] Expor o schema `clinica` na API (feito por SQL, migration 0004)
- [x] Publicar a função `prototipo` e validar a jornada ponta a ponta (17/11)
- [ ] Publicar as 5 funções; configurar segredos
- [ ] Criar o repositório privado no GitHub, com milestones e issues desta lista (aguarda conectar o GitHub)
- [ ] Hospedar o console e cadastrar os primeiros profissionais
- [ ] App na Meta com número de teste; enviar os 9 templates
- [ ] `cron.sql` agendado

### v0.4 · Calibração (23 a 29/11)
- [ ] Biblioteca de 30 casos sintéticos cobrindo as 5 rotas e os cenários do bloco 4
- [ ] Sessão de calibração com médicos (registro de concordância no próprio console)
- [ ] Transcrever as 15 recomendações ABESO pendentes, começando por R13, R16 e R19
- [ ] Revisão jurídica: termos de uso, privacidade, consentimento de telessaúde e de IA; parecer sobre a regra dos 180 dias
- [ ] Receber o schema do questionário do site e ajustar `mapa-site.ts`
- [ ] Decidir a plataforma de prescrição (Memed, Nexodata ou a da AIOS) e o provedor de vídeo de produção

### v1.0 · Piloto (30/11 a 6/12)
- [ ] Nome e CRM do diretor técnico nas mensagens
- [ ] Número oficial verificado e templates aprovados
- [ ] Reunião diária de 15 minutos com a fila e os indicadores
- [ ] Revisão de 100% das conversas da IA no fim de cada dia

## Indicadores acompanhados desde o piloto
- Tempo até a revisão médica (meta: 24 h; 12 h para prioridade alta)
- Urgências atendidas em até 15 min
- Concordância médico × motor (`v_indicadores.pct_divergencia_medico_motor`)
- Check-ins respondidos e pacientes sem resposta por 2 semanas
- Pacientes com plano multidisciplinar ativo (critério 3 da OMS)
- Eventos adversos graves e notificações pendentes no VigiMed
