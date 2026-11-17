# Matriz de conformidade técnica e regulatória

Pesquisa das normas em 17/11/2026. Não é parecer jurídico; validar com o jurídico e com o diretor técnico antes do piloto.
A tabela `clinica.referencias_protocolo` guarda esta matriz no banco, com status por item.

## Critérios da OMS (guideline GLP-1, 01/12/2025)

| # | Critério | Como o sistema atende | Status |
|---|---|---|---|
| C1 | Doença crônica, cuidado contínuo | Etapas da jornada, estadiamento (N4), prontuário | Implementado |
| C2 | ≥ 6 meses com monitoramento | Check-in semanal, `avaliarRetorno`, coluna `ok_oms_c2_monitoramento` | Implementado |
| C3 | Estilo de vida como padrão mínimo | Plano multidisciplinar gerado em toda avaliação e criado ao iniciar; conformidade por paciente | Implementado (conteúdo nutricional a produzir) |
| C4 | Prescrição qualificada e cadeia regulada | Só médico ativo emite receita (trigger); lista fechada de fármacos com bula para obesidade; flag de GLP-1 sem receita | Implementado |
| C5 | Exclusão de gestantes e contraindicações | N2; evento "gravidez" no seguimento | Implementado |
| C6 | Priorização por risco | Prioridade e SLA por cenário | Implementado |
| C7 | Registro, resultados, farmacovigilância | `eventos_adversos.notificar_vigimed`, `v_indicadores`, auditoria | Parcial: o envio ao VigiMed é manual |

## Os 9 blocos

B1 a B7 e B9 estão no motor (`engine.ts`). B8 (manutenção e descontinuação) está parcial: o sistema detecta obesidade controlada e sinaliza a discussão, mas o plano de descontinuação ainda é texto livre do médico.

## ABESO 2026

Transcritas e implementadas: R1 a R12, R17, R28, R30, R31, R32. **Pendentes de transcrição** (15): R13 a R16, R18 a R27 e R29. Elas aparecem no banco com status `pendente`; o protocolo v0 cita R13, R16 e R19 por número, então convém transcrevê-las primeiro.

## Normas brasileiras

| Norma | Exigência | Implementação |
|---|---|---|
| Res. CFM 2.314/2022 | TCLE de telemedicina; prontuário; presencial em intervalo ≤ 180 dias em doença crônica (art. 6º, §2º) | Consentimento `telemedicina` antes da triagem; tarefa automática aos 150 dias; coluna `ok_presencial_180d`. O §2º é contestado por entidades do setor, mas continua em vigor |
| Res. CFM 2.454/2026 | IA como apoio, supervisão humana, transparência ao paciente, auditabilidade. Publicada em 27/02/2026, com 180 dias para adequação | Aviso de IA na abertura e consentimento `uso_ia`; IA não decide nem prescreve; `interacoes_ia` registra cada chamada; médico registra se concorda com o motor e justifica divergência |
| Res. CFM 2.336/2023 | Nome e CRM do diretor técnico na comunicação | Variável `DIRETOR_TECNICO_APRESENTACAO` na mensagem de abertura |
| LGPD art. 11 | Base legal para dado sensível de saúde | Consentimento específico com versão e evidência; RLS; dados em São Paulo (sa-east-1) |
| LGPD art. 33 | Transferência internacional | Chamadas ao LLM (Anthropic) e à Meta saem do país: exige cláusulas contratuais e menção nos termos. O LLM pode ser desligado (`LLM_HABILITADO=false`) |
| Anvisa RDC 973/2025 | Retenção de receita de GLP-1, validade de 90 dias | `validade_dias = 90`; renovação só com revisão (seguimento aos 80 dias) |
| Anvisa RDC 1.000/2025 | Receita eletrônica com retenção via SNCR | A receita sai da plataforma de prescrição integrada (Memed, Nexodata ou similar); confirmar a data de obrigatoriedade |
| Código de Ética Médica, art. 68 | Vedada a interação do médico com a venda do medicamento | O fluxo nunca oferece remédio antes da avaliação; a farmácia fica fora da conversa clínica |

## Política do WhatsApp (Meta)

- Desde 15/01/2026, a Meta proíbe na API do WhatsApp Business **assistentes de IA de uso geral** como funcionalidade principal. IA usada pela empresa para atender os próprios clientes continua permitida. O assistente daqui é restrito à jornada e só responde a partir de um FAQ aprovado.
- Fora da janela de 24 horas após a última mensagem do paciente, só templates aprovados. O sistema troca texto por template automaticamente.
- A política de comércio da Meta restringe a venda de medicamentos de prescrição pelo canal (conferir a versão vigente). Por isso não há preço, oferta ou checkout de remédio no WhatsApp.

## Riscos abertos

1. **Diretor técnico e CNPJ**: a mensagem de abertura precisa do nome e CRM reais antes do piloto.
2. **Medidas autoinformadas**: peso e cintura chegam do paciente. A política de não tratar IMC < 27 na telemedicina mitiga, mas a primeira consulta por vídeo pode exigir pesagem na câmera.
3. **Vídeo**: o modo Jitsi público serve só para desenvolvimento. Em produção, usar provedor com contrato de tratamento de dados (Daily já integrado) ou o vídeo da plataforma de prontuário.
4. **Prontuário oficial**: este banco registra a jornada; se a AIOS já tiver prontuário certificado (SBIS/CFM), integrar em vez de duplicar.
5. **Dados no projeto Supabase da sua organização "Medicina Corporativa"**: para produção, transferir o projeto para uma organização da clínica ou da AIOS, com contrato de operador de dados.
