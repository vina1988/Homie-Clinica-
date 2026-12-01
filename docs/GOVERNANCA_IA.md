# Governança de IA (Etapa 1 do modelo híbrido)

Base: Res. CFM 2.454/2026 (em vigor desde 26/08/2026). Desenho completo no documento "Homie · Modelo de cuidado híbrido (humano + IA)".

## O que existe na plataforma

| Peça | Onde | O que faz |
| --- | --- | --- |
| Consentimento de IA separado | `_shared/conversa.ts` (consent_canal) | Botões "Autorizo os dois", "Só telessaúde" e "Não autorizo". Quem recusa a IA segue só com a equipe (`conversas.sem_ia`): sem classificação nem interpretação por IA, dúvidas livres vão direto para humano |
| Trava de validação | `_shared/ia_saida.ts`, tabelas `ia_politica` e `ia_saidas` | Toda resposta redigida pela IA passa pela política da categoria: envio direto, validação antes do envio ou só humano |
| Fila de validação | Console → Validação de IA; ações `ia_fila` e `ia_validar` (função kanban) | Aprovar, editar ou recusar. Conduta médica só médico valida. Prazo vencido vira tarefa `validacao_ia` (agendador) |
| Política e indicadores | Console → Validação de IA → Política | Modo e prazo por categoria (só diretor técnico altera, com auditoria); aprovadas sem edição, editadas e recusadas em 90 dias, para decidir quando destravar |
| Inventário de IA | Tabela `ia_sistemas`; Console → Validação de IA → Inventário | Sistemas de IA com finalidade, modelo, risco e supervisão |
| Registro no prontuário | Ficha → Prontuário → Apoio de IA | O que a IA propôs, quem validou, o que foi enviado e o consentimento de IA |
| Detector de risco | `_shared/engine.ts` (`triarTexto`) | Alerta imediato (urgência clínica, ideação suicida, autolesão) e sinais de cuidado (purgação, laxante para emagrecer, restrição grave, compulsão, imagem corporal) → tarefa `saude_mental` em 2 h, conversa passa para humano |

## Regras

- Categoria desconhecida nunca sai direto.
- Categorias "nunca libera" (conduta médica, risco emocional ou alimentar) não aceitam envio direto nem por erro de configuração (restrição no banco e no código).
- Mudar o texto de instrução de um agente = subir a versão em `VERSOES_AGENTE`. A versão fica gravada em cada saída.
- Destravar uma categoria exige o critério da política atingido e aprovação da Comissão de IA e Telemedicina, registrada em ata.

## Etapas 2 e 3

| Peça | Onde | O que faz |
| --- | --- | --- |
| Biblioteca versionada | Tabela `biblioteca`; Console → Validação de IA → Biblioteca | Conteúdo por pilar. Editar cria versão em rascunho; só médico aprova; uma versão aprovada por chave. Os agentes usam só a aprovada |
| Registro de agentes | Tabelas `agentes` e `agentes_versoes`; aba Agentes | Instruções versionadas (histórico preservado), situação ativo/piloto/desligado; só o diretor técnico altera |
| Orquestrador e assistente de alimentação | `_shared/conversa.ts` (intenção `duvida_habito`) e `_shared/agentes.ts` | Dúvida de hábito vai ao agente do pilar; ele só responde com conteúdo aprovado e citado, e a resposta passa pela trava (`orientacao_habito`). Pedido de plano individual vira tarefa de encaminhamento. Sem agente ou fora do escopo: equipe |
| Rastreio de bem-estar | `_shared/rastreio.ts`; regra `rastreio_bem_estar` da régua (rascunho até aprovação) | A cada 4 semanas: PHQ-2, GAD-2, comportamento alimentar (adaptado, não validado), prontidão para exercício. Resultado alterado vira tarefa para humano |
| Parceiros e encaminhamentos | Função `modelo`; Console → Parceiros; Ficha → Encaminhamentos | Proposta ao paciente pelo WhatsApp com aceite e consentimento de compartilhamento (`compartilhamento_parceiro`); retorno do parceiro registrado; benefícios do paciente (Wellhub, TotalPass, plano) |
| Copiloto da enfermagem | View `v_enfermagem_fila`; Console → Meu dia (enfermagem) | Fila por risco com motivos e rascunho de mensagem montados a partir dos dados, sem IA generativa |
| Indicadores do modelo | Aba Indicadores do modelo | Indicador-guia (perda ≥ 5% em 24 semanas, sem evento grave, ativo), aprovação da IA sem edição, tempo de validação, recusas de IA, sinais de cuidado |

## Etapa 4: ciclo de versões dos agentes

- Instrução nova = **versão candidata** (`agentes.versao_candidata`), fora do ar.
- **Casos-teste** (`ia_casos_teste`): os do detector de risco (sem IA) rodam em todo teste; os de cada agente simulam o mesmo caminho do paciente (detector antes, agente depois). Execução aprovada = nenhuma falha crítica e ≥ 80% de acerto (`ia_testes_execucao`).
- **Liberação gradual**: 10%, 25% ou 50% dos pacientes, por sorteio estável (`faixaPaciente`), só com teste aprovado da própria candidata.
- **Concluir** promove a candidata para todos e guarda a anterior (`substituida`); **reverter** descarta a candidata ou volta para a versão aprovada anterior. Tudo auditado.
- Desempenho por versão (aprovadas sem edição, recusadas) aparece na aba Agentes para decidir concluir ou reverter.

## Etapa 5: assistentes de movimento e bem-estar emocional

- Agentes `movimento` e `bem_estar` em piloto, com biblioteca inicial em rascunho (8 conteúdos) e casos-teste próprios.
- Bem-estar emocional: psicoeducação e autocuidado, nunca terapia; desesperança passou a ser sinal de cuidado no detector.
- Sono ainda não tem assistente (dúvidas vão para a equipe); o conteúdo de sono fica na biblioteca para uso futuro.
