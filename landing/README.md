# Homie · kit de integração da landing com a plataforma

Pacote preparado em 01/12/2026 para levar à conversa da plataforma (repositório Homie-Clinica, Supabase) e colocar a landing no ar.

- **Landing temporária:** https://homiesaude.healthops.com.br
- **WhatsApp da jornada:** +55 11 97098-5331 (`5511970985331`)
- **Projeto Supabase:** `bxtyexmhaitxpvhkloeh` (hoje chamado "Bolt Med Brasil – Jornada Clínica"; renomear para "Homie – Plataforma Clínica")
- **Canal principal de parceria:** Bolt Med (`bolt`)

## O que tem no pacote

| Pasta | Conteúdo |
|---|---|
| `site/` | Landing estática pronta para o Cloudflare Pages: página inicial, calculadora, funil de avaliação (passos 1 a 4), confirmação, tela de pagamento (modelo), minutas de privacidade, termos e cancelamento, `_headers`, `_redirects`, `robots.txt` |
| `site/js/` | `config.js` (endereços e número), `dc-lite.js` (motor das telas), `homie-origem.js` (canal, campanha, botão, links de WhatsApp, medição), `homie-intake.js` (envio para a plataforma, com Turnstile), `homie-funnel.js` (passos da avaliação), `paginas/*.js` (lógica de cada tela) |
| `plataforma/supabase/migrations/` | Canais, campanhas, origens, contatos da calculadora, limite anti-abuso, código HM e funil por origem |
| `plataforma/supabase/functions/intake-landing/` | Função pública que recebe a avaliação e os contatos da calculadora |
| `plataforma/supabase/functions/_shared/` | `origem.ts` (reconhece os códigos no WhatsApp) e `mapa-landing.ts` (respostas da landing → motor) |
| `docs/` | Contrato da API, canais e campanhas, mensagens do WhatsApp, medição, publicação, pendências e riscos |
| `ferramentas/gerador-de-links.html` | Gerador interno de links por canal, campanha e botão (landing e WhatsApp) |
| `fontes-canvas/` | Fontes das telas do canvas de design (referência; o site em `site/` é gerado a partir delas) |

## Como tudo se conecta

```
Visitante ─► landing (?canal=… &campanha=… &utm_*)
              │  homie-origem.js guarda 1º e último toque (sem dado de saúde)
              ├─► "Começar avaliação" ─► passos 1–4 ─► POST intake-landing ─► clinica.origens (código HM-XXXXX)
              │                                               └─► receberSite(canal, respostas, consentimentos) ─► paciente + motor + fila
              │      confirmação ─► botão WhatsApp "Meu código é HM-XXXXX" ─► whatsapp-webhook ─► vincularConversa() ─► complemento
              ├─► botões de WhatsApp (data-wa) ─► "(#LP-HERO.canal.campanha)" ─► whatsapp-webhook ─► origem "whatsapp_direto" ─► triagem
              └─► calculadora ─► "Enviar meu resumo" ─► POST intake-landing ─► clinica.leads_calculadora (não é paciente)
Bolt ─► questionário do site dela ─► intake-site?canal=bolt (assinado, já existe)  ·  ou link para a landing ?canal=bolt
```

Sem forma de pagamento na Meta, quem abre a conversa é o paciente (botão com código). Isso abre a janela de atendimento sem precisar de modelo de mensagem pago. Quando houver pagamento, ativar o modelo `boas_vindas_direto` (ver `docs/MENSAGENS-WHATSAPP.md`).

## Roteiro para a conversa da plataforma (em ordem)

1. **Banco.** Revisar e aplicar `plataforma/supabase/migrations/20261201120000_canais_campanhas_origens.sql`. Conferir o nome da chave de `clinica.canais` e da tabela de pacientes. Garantir que o schema `clinica` esteja acessível para a função (mesmo padrão do `_shared/db.ts`).
2. **`receberSite`.** Ajustar `_shared/intake.ts` para aceitar `canal`, `origem_codigo` e `enviar_boas_vindas: false`, e devolver `paciente_id` (contrato em `docs/CONTRATO-INTAKE-LANDING.md`). Trocar o texto "Recebemos sua avaliação da Bolt Med" por um texto neutro (ver `docs/MENSAGENS-WHATSAPP.md`).
3. **Funções.** Copiar `intake-landing/`, `_shared/origem.ts` e `_shared/mapa-landing.ts` para o repositório. Se o repositório tiver `_shared/db.ts`, trocar o `createClient` da função pelo helper existente.
4. **Webhook.** No `whatsapp-webhook`, chamar `vincularConversa(db, waId, texto)` na primeira mensagem de texto de cada número, antes da triagem. Se voltar `tipo: "avaliacao"`, responder com `mensagemAvaliacaoRecebida(...)` e seguir só com o que faltou perguntar.
5. **Segredos** (Edge Functions › Secrets): `TURNSTILE_SECRET`, `ALLOWED_ORIGINS=https://homiesaude.healthops.com.br`, `INTAKE_HASH_SALT` (texto aleatório). Para teste sem Turnstile: `INTAKE_PERMITIR_SEM_TURNSTILE=true` (tirar antes de divulgar).
6. **Publicar** `intake-landing` com `--no-verify-jwt` (é pública; a proteção é CORS, Turnstile e limite por IP) e republicar o `whatsapp-webhook`.
7. **Turnstile.** Criar o widget no Cloudflare para `homiesaude.healthops.com.br` e colar a chave pública em `site/js/config.js` (`turnstileSiteKey`).
8. **Site no ar.** Seguir `docs/PUBLICACAO.md` (Cloudflare Pages + domínio).
9. **Teste de ponta a ponta** (checklist em `docs/PUBLICACAO.md`).
10. **Antes de divulgar:** resolver as pendências de `docs/PENDENCIAS-E-RISCOS.md`, principalmente a transparência sobre IA e a revisão jurídica das frases de independência.
