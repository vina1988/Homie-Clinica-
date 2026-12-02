# Medição de cliques e conversões

## Princípios

- **Nenhum dado de saúde** vai para Google, Meta ou qualquer ferramenta de anúncio. Mandar resposta de saúde para pixel é compartilhar dado sensível sem base na LGPD.
- Eventos de navegador **só depois do aceite** de cookies de medição (`localStorage.homie_cookies = "all"`).
- A **conversão real** é contada na plataforma (`clinica.v_funil_origem`), não no pixel.

## Eventos enviados ao `dataLayer` (com consentimento)

| Evento | Quando | Dados |
|---|---|---|
| `cta_avaliacao_click` | Clique em qualquer "Começar avaliação" | `posicao` (seção), `objetivo`, `canal`, `campanha` |
| `whatsapp_click` | Clique em botão de WhatsApp | `posicao`, `ref` |
| `cta_calculadora_click` | Clique para a calculadora | `posicao` |
| `avaliacao_inicio` | Abre o passo 1 | `objetivo` |
| `avaliacao_passo` | Abre cada passo | `passo` |
| `avaliacao_enviada` | Envio aceito pela plataforma | — |
| `calculadora_lead_enviado` | Contato da calculadora aceito | — |

Para ligar o Google Tag Manager: incluir o snippet do GTM em `index.html`, `calculadora.html` e nos passos do funil, **carregado só após o aceite** (ou com Consent Mode v2 em `denied` por padrão). O `_headers` já permite `googletagmanager.com` e `google-analytics.com`. Para o pixel da Meta, acrescentar os domínios ao CSP e usar só os eventos acima, sem parâmetros de saúde.

## Funil na plataforma

`select * from clinica.v_funil_origem order by semana desc, canal;`

Colunas: avaliações enviadas, conversas abertas (código HM usado no WhatsApp), WhatsApp direto pelos botões, contatos da calculadora, encaminhados por parceiro e pacientes. Para fechar o funil até a cobrança, ligar `clinica.origens.paciente_id` às tabelas de decisão clínica e de pagamento quando existirem.

## Taxa de clique (CTR) por botão

- No navegador: `cta_avaliacao_click` e `whatsapp_click` por `posicao` ÷ visualizações de página.
- Na plataforma: `ref_botao` e `cta` em `clinica.origens` mostram qual botão gerou paciente, e não só clique.
