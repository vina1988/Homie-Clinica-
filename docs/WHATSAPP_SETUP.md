# Cadastro do WhatsApp na Meta (passo a passo para você)

Tempo estimado: 1 a 2 horas, mais a verificação da empresa (1 a 5 dias úteis).

## 1. Pré-requisitos
- Conta no Meta Business (business.facebook.com) em nome do CNPJ que vai operar (a clínica).
- Número de telefone novo, que não esteja em uso no app WhatsApp nem no WhatsApp Business.
- Site com política de privacidade e termos (o link entra em `LINK_TERMOS`).

## 2. Criar o app
1. developers.facebook.com → Meus apps → Criar app → tipo **Empresa**.
2. Adicionar o produto **WhatsApp** e vincular ao Business Manager.
3. Em WhatsApp → Configuração da API: adicionar o número, verificar por SMS e anotar o **Phone number ID**.
4. Criar um **usuário do sistema** (Configurações do negócio → Usuários do sistema) com permissões `whatsapp_business_messaging` e `whatsapp_business_management`, e gerar um **token permanente**.
5. Em Configurações do app → Básico, copiar o **App Secret**.

## 3. Ligar o webhook
- URL de retorno: `https://<ref-do-projeto>.supabase.co/functions/v1/whatsapp-webhook`
- Token de verificação: o mesmo valor que você colocar em `WA_VERIFY_TOKEN`.
- Assinar o campo **messages**.

## 4. Segredos no Supabase
```bash
supabase secrets set \
  WA_PHONE_NUMBER_ID=... WA_ACCESS_TOKEN=... WA_APP_SECRET=... WA_VERIFY_TOKEN=<texto-aleatório> \
  CLINICA_NOME=Homie CLINICA_CNES=... CLINICA_ENDERECO="Rua ..., nº, bairro, cidade/UF, CEP" CLINICA_TELEFONE=... \
  DIRETOR_TECNICO_APRESENTACAO="Diretor técnico: Dr. Nome Sobrenome, CRM-SP 000000" \
  LINK_TERMOS=https://... TERMOS_VERSAO=v1-2026-12 LINK_AVALIACAO=https://... WEBHOOK_SECRET_BOLT=<texto-aleatório> \
  ANTHROPIC_API_KEY=... LLM_MODELO=claude-haiku-5-5 \
  VIDEO_PROVEDOR=daily DAILY_API_KEY=... CRON_SECRET=<texto-aleatório> CONSOLE_ORIGIN=https://console...
```
Sem `WA_ACCESS_TOKEN`, as funções rodam em **modo simulação**: registram as mensagens no log sem enviar. Sem as variáveis `CLINICA_*`, `LINK_TERMOS` e `LINK_AVALIACAO`, as mensagens mostram "[configurar ...]" no lugar do dado (de propósito, para não inventar link). O número de WhatsApp deve estar em nome da Homie, que é quem trata os dados de saúde.

## 5. Templates para aprovar (categoria Utilidade, idioma pt_BR)

| Nome | Texto sugerido | Variáveis |
|---|---|---|
| `boas_vindas_parceiro` | Olá, {{1}}! Aqui é a Homie, clínica responsável pelo seu acompanhamento de saúde. Recebemos a avaliação que você preencheu com {{2}} e vamos seguir por aqui. {{3}}. Usamos um assistente com IA para organizar as perguntas; as decisões clínicas são sempre da equipe de saúde. Botão: Continuar | primeiro nome; nome do parceiro (ou "nosso parceiro", se o contrato não permitir citar); diretor técnico e CRM |
| `checkin_semanal` | Olá! Está na hora do seu check-in semanal do acompanhamento. Leva 1 minuto. Botão: Fazer check-in | — |
| `teleconsulta_agendada` | Sua consulta por vídeo com {{1}} está marcada para {{2}}. Acesse pelo link: {{3}} | profissional, data, link |
| `mensagem_equipe` | {{1}}, da equipe de cuidado, enviou uma mensagem para você. Responda aqui para ver. | profissional |
| `resultado_avaliacao` | Sua avaliação foi revisada pela equipe médica. Responda esta mensagem para ver o retorno. | — |
| `lembrete_presencial` | O médico indicou uma consulta presencial no seu acompanhamento. Responda para agendar. | — |
| `renovacao_receita` | Sua receita vence em breve. Para renovar, o médico precisa revisar seu acompanhamento. Responda para começar. | — |
| `reengajamento` | Sentimos sua falta no check-in. Está tudo bem? Responda aqui, mesmo que seja só um "oi". | — |
| `conteudo_educativo` | Dica da equipe: proteína em todas as refeições e treino de força ajudam a preservar a massa muscular. | — |

Cuidados para aprovação: não citar nome de medicamento, preço, promessa de perda de peso nem "antes e depois".

## 6. Teste
Envie um payload de teste para `intake-site` (ver `docs/INTEGRACAO_SITE.md`) com o seu número. O template de boas-vindas chega; responda "Continuar" e o complemento começa. No console, a tarefa aparece na fila ao fim do questionário.


### Template `atualizacao_plano` (utilidade)
Usado quando o médico decide a conduta de seguimento e o paciente está fora da janela de 24 h.
> Olá! Seu médico revisou seu acompanhamento e atualizou o seu plano de tratamento. Responda esta mensagem para ver as orientações.
Botão de resposta rápida: "Ver orientações".


### Template `dados_receita` (utilidade)
Fora da janela de 24 h, para pedir os dados da receita.
> Olá! Para emitir sua receita, precisamos de alguns dados (CPF, data de nascimento e endereço). Responda esta mensagem para começar.
Botão de resposta rápida: "Enviar meus dados" (payload `dados:iniciar`).

### Template `receita_pronta` (utilidade)
> Olá! Sua receita digital está pronta e assinada. Responda esta mensagem para recebê-la aqui.
