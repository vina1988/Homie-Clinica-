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
