# Mensagens do WhatsApp

## 1. Resposta quando o paciente manda o código HM (sessão aberta pelo paciente, sem custo de modelo)

Gerada por `mensagemAvaliacaoRecebida()` em `_shared/origem.ts`:

> Olá, {primeiro nome}! Recebemos sua avaliação (código HM-4F2K7). A equipe de saúde analisa em até 48 horas e responde por aqui. Se faltar alguma informação, perguntamos nesta conversa. {Diretor técnico e CRM}. Usamos um assistente com IA para organizar as perguntas; as decisões clínicas são sempre de um médico. Em caso de urgência, ligue 192.

Depois dela, o webhook segue com o complemento só do que faltou (exames, medidas, consentimento de IA se ainda não houver).

## 2. Texto padrão das mensagens pré-preenchidas (landing)

- Botões: `Olá! Quero falar com a equipe da Homie. (#LP-HERO.direto)`
- Confirmação: `Oi! Meu código de avaliação é HM-4F2K7.`
- Falha no envio: `Olá! Tentei enviar minha avaliação pelo site e não consegui. (#AVALIACAO-ERRO.direto)`

## 3. Modelos para aprovar na Meta (quando houver forma de pagamento)

**`boas_vindas_direto`** · categoria Utilidade · pt_BR
> Olá, {{1}}! Recebemos sua avaliação na Homie (código {{2}}). A equipe de saúde analisa em até 48 horas e responde por aqui. {{3}}. Usamos um assistente com IA para organizar as perguntas; as decisões clínicas são sempre de um médico.
> Botão de resposta rápida: Continuar

Variáveis: {{1}} primeiro nome · {{2}} código HM · {{3}} "Diretor técnico: Vinicius Moura Vieira, CRM-RJ 52967980".

**`boas_vindas_site` (ajuste do existente, canal de parceiros):** trocar "Recebemos sua avaliação da Bolt Med e vamos seguir seu acompanhamento por aqui" por:
> Olá, {{1}}! Recebemos seu encaminhamento e a Homie, clínica independente, vai seguir seu acompanhamento por aqui. {{2}}. Usamos um assistente com IA para organizar as perguntas; as decisões clínicas são sempre de um médico.

Não citar nome de parceiro, farmácia ou medicamento em nenhum modelo.
