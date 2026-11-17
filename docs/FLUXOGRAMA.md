# Fluxograma da jornada clínica (protocolo v0.1)

Legenda de responsabilidade: **[Regra]** motor determinístico · **[IA]** assistente restrito · **[Médico]** decisão humana · **[Equipe]** nutrição, psicologia, educação física, suporte.

## 1. Entrada, triagem e avaliação médica (N0 a N6)

```mermaid
flowchart TD
  S0([Paciente responde o questionário no site do parceiro<br/>consentimentos LGPD, telessaúde, IA e opt-in de WhatsApp]) --> I[intake-site: mapeia respostas<br/>isola preferência de remédio · auditoria]
  I --> I2{Site coletou tudo<br/>o que o motor exige?}
  I2 -- sim --> N1
  I2 -- não --> T0[Template de boas-vindas no WhatsApp<br/>diretor técnico e CRM · aviso de IA]
  W0([Mensagem direta no WhatsApp sem passar pelo site]) --> L[Link para o questionário do site]
  T0 --> B{Sinal de alerta no texto?<br/>[Regra] triarTexto · vale em qualquer etapa}
  B -- sim --> U[[URGÊNCIA<br/>tarefa em 15 min · modo humano<br/>orientação 192 / CVV 188]]
  B -- não --> E{Consentimento de telessaúde e de IA<br/>já dado no site? · Lei 14.510 art. 26-G}
  E -- não, recusa --> X1([Sem atendimento remoto · oferta de presencial])
  E -- sim --> F[N0 · Complemento no WhatsApp<br/>só os itens que o site não coletou:<br/>bloqueios, PHQ-9, SCOFF, AUDIT-C, SARC-F ≥ 60, STOP-Bang]
  F -->|resposta livre não entendida| F1[[IA] interpreta → valor estruturado<br/>3 falhas → humano]
  F1 --> F
  F --> N1{N1 · IMC ≥ 30?<br/>ou ≥ 27 + comorbidade?<br/>ABESO R4}
  N1 -- não --> NE[Rota: não elegível<br/>R5 sinalizada, fora da telemedicina]
  N1 -- sim --> N2{N2 · Bloqueio absoluto?<br/>gestação, lactação, planeja gravidez,<br/>CMT/NEM2, hipersensibilidade · OMS C5}
  N2 -- sim --> BL[Rota: bloqueado]
  N2 -- não --> N3{N3 · Fora do fluxo?<br/>DM1, pancreatite, biliar, gastroparesia,<br/>bariátrica &lt; 12 m, TA/SCOFF ≥ 2, PHQ-9 ≥ 15,<br/>insulina/SU sem assistente, &gt; 75 a, SARC-F ≥ 4}
  N3 -- sim --> CS[Rota: consulta síncrona<br/>SLA 24 h · prioridade alta]
  N3 -- não --> RA[Rota: revisão assíncrona<br/>SLA 12–24 h conforme cenário]
  CS --> N4
  RA --> N4[N4 · Estadiamento e cenário<br/>DCV, IC, MASH, AOS, OA, DM2, pré-DM, DRC · OMS C6]
  N4 --> N5[N5 · Exames: disponíveis ou para o 1º retorno<br/>HbA1c, lipídios, TFG, ALT/AST, FIB-4, albuminúria, Lp(a)]
  N5 --> N6[N6 · Sugestão de apoio ao médico<br/>molécula por cenário · ABESO R9, R10, R17]
  NE --> MD
  BL --> MD
  N6 --> MD{{[Médico] revisa no console<br/>concorda / discorda com justificativa<br/>assina atendimento no prontuário}}
  MD -- iniciar --> T[Receita na plataforma de prescrição<br/>ICP-Brasil · 90 dias · retenção RDC 973/2025]
  MD -- vídeo --> V[Teleconsulta dentro da ferramenta<br/>link no WhatsApp · sala embutida no console]
  V --> MD
  MD -- não elegível / contraindicado / encaminhar --> O[Mensagem explicativa + oferta de<br/>acompanhamento nutricional e físico]
  T --> P[Plano multidisciplinar obrigatório · OMS C3<br/>nutrição · atividade física · saúde mental]
  P --> S([Acompanhamento])
```

## 2. Acompanhamento, resposta e retenção (N7 e N8)

```mermaid
flowchart TD
  S([Em tratamento]) --> W[Check-in semanal no WhatsApp<br/>peso, dose aplicada, efeitos, proteína, treino, humor]
  W -->|sem resposta 48 h| R1[Reengajamento automático]
  R1 -->|2 sem resposta em 3 semanas| R2[[Tarefa de retenção para a equipe]]
  W --> EA{Evento adverso?<br/>[Regra] B7}
  EA -- sinal de alerta --> U[[URGÊNCIA · suspender · presencial<br/>VigiMed]]
  EA -- grave --> CS[Consulta síncrona em 24 h · VigiMed]
  EA -- leve --> M[Orientação e manter degrau]
  EA -- não --> RESP{≥ 12 semanas na dose eficaz<br/>e perda &lt; 5%?}
  RESP -- sim --> RI[[Médico: checar adesão e dose;<br/>subir, trocar ou encaminhar<br/>gatilho de revisão, não suspensão automática]]
  RESP -- não --> CTRL{Perda ≥ 10%?<br/>ABESO R7}
  CTRL -- sim --> MAN[N8 · Manutenção · ABESO R12<br/>manter ou reduzir com regra de resgate]
  CTRL -- não --> TIT[Titulação de bula · B5]
  M --> TIT
  TIT --> RET[Retorno médico mensal nos 3 primeiros meses<br/>depois a cada 1–3 meses]
  MAN --> RET2[Retornos a cada 3–6 meses]
  RET --> PRES{Médico indicou presencial<br/>ou paciente pediu?<br/>Lei 14.510 art. 26-C e 26-A, III}
  RET2 --> PRES
  PRES -- sim --> PR[[Agendar atendimento presencial]]
  PRES -- não --> W
  RET --> REN[Renovação de receita aos 80 dias<br/>só com revisão médica]
  REN --> W
```

## 3. Quem faz o quê

| Etapa | Regra | IA | Médico | Equipe |
|---|---|---|---|---|
| Sinal de alerta | Detecta e escala | Não participa | Atende | Suporte aciona |
| Consentimentos | Recebe do site com evidência; completa no WhatsApp se faltar | — | — | — |
| Questionário | Site primeiro; WhatsApp só completa | Interpreta resposta livre | — | — |
| Elegibilidade e rota | N1 a N5 | — | Confirma ou diverge | — |
| Escolha do fármaco | Sugere por cenário | — | **Decide e prescreve** | — |
| Dúvidas no WhatsApp | — | Só FAQ aprovado; clínica vai à equipe | Responde dúvida clínica | Suporte, logística |
| Check-ins e retenção | Agenda, mede, escala | — | Revê quando há gatilho | Contato ativo |
| Estilo de vida | Gera plano mínimo | — | Valida | Nutrição, psicologia, educação física |
