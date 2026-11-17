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
| Lei 14.510/2022 (telessaúde) | Autonomia do profissional para decidir sobre telessaúde e presencial (art. 26-C); consentimento livre e esclarecido (art. 26-G, I); direito de recusa e presencial sempre que solicitado (art. 26-A, III) | Consentimento `telessaude` coletado no site ou no WhatsApp; presencial quando o médico indica (botão no console) ou o paciente pede (tarefa automática); coluna `ok_presencial_quando_indicada` |
| Res. CFM 2.314/2022, art. 6º, §2º | Presencial a cada 180 dias em doença crônica | **Não aplicada**, por decisão da direção técnica (17/11/2026), com base na Lei 14.510/2022. Ver risco 6 |
| Res. CFM 2.454/2026 | IA como apoio, supervisão humana, transparência ao paciente, auditabilidade. Publicada em 27/02/2026, com 180 dias para adequação | Aviso de IA na abertura e consentimento `uso_ia`; IA não decide nem prescreve; `interacoes_ia` registra cada chamada; médico registra se concorda com o motor e justifica divergência |
| Res. CFM 2.336/2023 | Nome e CRM do diretor técnico na comunicação | Variável `DIRETOR_TECNICO_APRESENTACAO` na mensagem de abertura |
| LGPD art. 11 | Base legal para dado sensível de saúde | Consentimento específico com versão e evidência; RLS; dados em São Paulo (sa-east-1) |
| LGPD art. 33 | Transferência internacional | Chamadas ao LLM (Anthropic) e à Meta saem do país: exige cláusulas contratuais e menção nos termos. O LLM pode ser desligado (`LLM_HABILITADO=false`) |
| Anvisa RDC 973/2025 | Retenção de receita de GLP-1, validade de 90 dias | `validade_dias = 90`; renovação só com revisão (seguimento aos 80 dias) |
| Anvisa RDC 1.000/2025 | Receita eletrônica com retenção via SNCR | A receita sai da plataforma de prescrição integrada (Memed, Nexodata ou similar); confirmar a data de obrigatoriedade |
| Código de Ética Médica, art. 68 | Vedada a interação do médico com a venda do medicamento | O fluxo nunca oferece remédio antes da avaliação; a farmácia fica fora da conversa clínica |

## Política do WhatsApp (Meta)

- Desde 15/01/2026, a Meta proíbe na API do WhatsApp Business **assistentes de IA de uso geral** como funcionalidade principal. IA usada pela empresa para atender os próprios clientes continua permitida. O assistente daqui é restrito à jornada e só responde a partir de um FAQ aprovado.
- Fora da janela de 24 horas após a última mensagem do paciente, só templates aprovados. O sistema troca texto por template automaticamente. A primeira mensagem depois do site é um template, e por isso o opt-in de WhatsApp precisa ser coletado no site.
- A política de comércio da Meta restringe a venda de medicamentos de prescrição pelo canal (conferir a versão vigente). Por isso não há preço, oferta ou checkout de remédio no WhatsApp.

## Riscos abertos

1. **Diretor técnico e CNPJ**: a mensagem de abertura precisa do nome e CRM reais antes do piloto.
2. **Medidas autoinformadas**: peso e cintura chegam do paciente. A política de não tratar IMC < 27 na telemedicina mitiga, mas a primeira consulta por vídeo pode exigir pesagem na câmera.
3. **Vídeo**: o modo Jitsi público serve só para desenvolvimento. Em produção, usar provedor com contrato de tratamento de dados (Daily já integrado) ou o vídeo da plataforma de prontuário.
4. **Prontuário oficial**: este banco registra a jornada; se a AIOS já tiver prontuário certificado (SBIS/CFM), integrar em vez de duplicar.
5. **Dados no projeto Supabase da sua organização "Medicina Corporativa"**: para produção, transferir o projeto para uma organização da clínica ou da AIOS, com contrato de operador de dados.
6. **Regra dos 180 dias**: a resolução não foi revogada e o CRM fiscaliza com base nela. A decisão de seguir a lei fica registrada no banco (`referencias_protocolo`, status `fora_escopo_v1`). Convém um parecer jurídico arquivado antes do piloto, porque a responsabilidade recai sobre o diretor técnico.
7. **Preferência de remédio no site**: o site atual pede a preferência antes da avaliação, padrão que expôs a Voy à Anvisa. A plataforma isola esse campo (não chega ao motor nem ao médico) e registra na auditoria cada vez que ele chega, mas a correção definitiva é tirar a pergunta do site.


## Apoio à decisão no seguimento (v0.5)
- Res. CFM 2.454/2026 (DOU 27/02/2026, retificada em 05/03/2026; vigência 180 dias após a publicação, portanto em vigor desde o fim de agosto de 2026): a IA é apoio; a decisão é do médico.
- O motor de seguimento é determinístico, versionado (`seguimento-v0.1-2026-11`) e grava a entrada usada (`pareceres.entrada`) para reprodutibilidade e auditoria.
- A IA só interpreta mensagens e redige o resumo; não altera a conduta, não rebaixa risco e não escreve ao paciente. Sinais detectados por regra nunca são removidos pela IA.
- Conduta diferente da sugerida exige justificativa (validada na função e por trigger no banco). Indicador de concordância em `clinica.v_concordancia_motor`.
- Mudança de dose gera receita em rascunho: a assinatura continua na plataforma de prescrição com ICP-Brasil.
- Limiares e regras de titulação são propostas técnicas e precisam de validação da direção clínica antes do lançamento.


## Prontuário, arquivos e fotos (v0.7)
- Guarda: Lei 13.787/2018, art. 6º (mínimo de 20 anos) — triggers impedem excluir paciente e registros clínicos (exceto números de teste 55000…). Correções por novo registro ou exclusão lógica.
- Pedido do titular (LGPD art. 18): `clinica.bloquear_tratamento()` encerra o tratamento, cancela mensagens e revoga o consentimento de comunicação; o prontuário é conservado (LGPD art. 16, I).
- Arquivos em bucket privado `prontuario`; acesso por links assinados de 10 minutos; cada abertura de prontuário é registrada na auditoria.
- Fotos de progresso: consentimento específico (`fotos_progresso`), separado do termo geral; uso exclusivo no cuidado; nunca em divulgação sem nova avaliação jurídica (publicidade médica).
- Exames extraídos por IA entram como "pendente de conferência" e só valem após confirmação de um profissional.
- Peso por foto do corpo: não adotado (erro de ~8% na estimativa de IMC contra variação clínica de ~1%/semana). Foto da balança: leitura do visor para verificar o peso informado.
- Pendente de lançamento: assinatura ICP-Brasil dos atendimentos (fornecedor de certificado em nuvem) e validação jurídica do modelo de prontuário eletrônico.

## Parceiros e origem do paciente (v0.9)

| Regra | Norma | Como a plataforma cumpre |
|---|---|---|
| Não direcionar prescrição a farmácia específica (plataforma e médico) | Res. CFM 2.299/2021 | Nenhum texto indica farmácia; receita "na farmácia de sua escolha"; teste automático bloqueia "farmácia parceira" nas respostas |
| Médico sem interação ou dependência de farmácia ou comércio de medicamento | Código de Ética Médica, art. 68 | A clínica não vende medicamento; remuneração do parceiro não pode depender de prescrição (contrato) |
| Parceiro não acessa dado de saúde | LGPD, art. 11; sigilo profissional | Parceiro sem login; retorno só de eventos listados em `clinica.canais.retorno_permitido`, com consentimento `compartilhamento_parceiro` |
| Assunto comercial do parceiro respondido pelo parceiro | — | FAQs com escopo por canal (`paraCanal`) |

## Equipe multiprofissional (v0.9)

Normas verificadas em 17/11/2026. Confirmar com a direção técnica e o jurídico antes do uso.

| Profissão | Norma de teleatendimento | Regra na plataforma |
|---|---|---|
| Medicina | Res. CFM 2.314/2022 | CRM e UF obrigatórios; só médico emite receita de medicamento |
| Enfermagem | Res. Cofen 696/2022, alterada pelas 707/2022 e 717/2023 (registro ativo no Coren; registro da consulta mediada por TIC) | Coren e UF obrigatórios; escreve na área de enfermagem |
| Nutrição | Res. CFN 760/2023 (TCLE antes do primeiro atendimento) | CRN obrigatório; atendimento remoto bloqueado sem `tcle_telenutricao` aceito |
| Psicologia | Res. CFP 9/2024 (TDICs) e Res. CFP 5/2025 (prontuário único só com o necessário) | CRP obrigatório; registro completo em `registros_psicologia`, visível só para psicólogos e auditado sem conteúdo |
| Educação física | Res. Confef 542/2024 (registro ativo no sistema Confef/CREFs) | CREF obrigatório; escreve na área física |
| Atendimento administrativo | — | Sem conselho; sem acesso a avaliação, exames, condutas e receitas |

Pendências: conferir o registro de cada profissional no cadastro do conselho (campo `registro_verificado_em`); decidir o que o atendimento administrativo pode ler das conversas do WhatsApp (hoje lê as mensagens para responder dúvidas operacionais); Res. Cofen 801/2026 permite prescrição pelo enfermeiro em protocolo, mas a política da Homie mantém a prescrição de GLP-1 exclusiva do médico.
