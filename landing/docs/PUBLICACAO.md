# Publicação · homiesaude.healthops.com.br

## 1. Cloudflare Pages (o DNS de healthops.com.br já está no Cloudflare)

Opção A, pelo painel: Workers & Pages › Create › Pages › **Upload assets** › projeto `homie-landing` › enviar o conteúdo da pasta `site/` (a pasta inteira, com `_headers` e `_redirects`).

Opção B, pelo terminal (Node instalado):
```powershell
cd <pasta do kit>\site
npx -y wrangler@latest pages deploy . --project-name homie-landing
```

Depois: projeto `homie-landing` › **Custom domains** › `homiesaude.healthops.com.br`. O Cloudflare cria o registro DNS sozinho.

## 2. Antes de subir, conferir em `site/js/config.js`

- `intakeUrl`: endereço da função `intake-landing` publicada.
- `whatsapp`: `5511970985331`.
- `turnstileSiteKey`: chave pública do widget Turnstile (Cloudflare › Turnstile › Add site › domínio `homiesaude.healthops.com.br`, modo Managed). A chave secreta vai para o segredo `TURNSTILE_SECRET` no Supabase.

## 3. Itens fixos a trocar no conteúdo

`[Nº]` do CREMERJ e do CNES (CRM 1229109 e CNES 2849232 aparecem em material anterior do projeto: confirmar), `[E-MAIL]` do encarregado de dados, foto e minicurrículo do diretor técnico, endereço da sede (o rodapé ainda mostra a Marquês de São Vicente, que não funciona mais como clínica; atualizar se a sede mudar para SP), minutas legais.

## 4. Teste de ponta a ponta

1. Abrir `https://homiesaude.healthops.com.br/?canal=bolt&campanha=lancamento_dez26` e conferir, no armazenamento do navegador, `homie_origem_v1` com canal `bolt`.
2. Clicar em "Fale com a equipe no WhatsApp": a mensagem deve terminar com `(#LP-HERO.bolt.lancamento_dez26)`. Enviar e conferir em `clinica.origens` uma linha `whatsapp_direto` com canal `bolt`.
3. Fazer a avaliação completa com um celular de teste. A confirmação deve mostrar `HM-XXXXX`; conferir em `clinica.origens` (tipo `avaliacao`, código igual) e o paciente criado na fila do console.
4. Na confirmação, tocar em "Abrir conversa no WhatsApp" e enviar. O webhook deve responder com a mensagem de avaliação recebida e preencher `wa_id` na origem.
5. Calculadora: enviar o resumo e conferir em `clinica.leads_calculadora`.
6. Forçar erro (função fora do ar): a avaliação deve oferecer o WhatsApp com `#AVALIACAO-ERRO`.
7. Celular real: botão fixo "Começar avaliação", menu recolhido, conversa sem moldura.
8. `select * from clinica.v_funil_origem;` mostra as entradas do teste por canal.

## 5. Para liberar ao público

- Revisão jurídica das minutas e das frases de independência; remover os avisos "Minuta".
- Tirar `X-Robots-Tag: noindex` do `_headers` e liberar o `robots.txt`.
- Remover `INTAKE_PERMITIR_SEM_TURNSTILE` do Supabase.
- Colocar o link da política de privacidade no app da Meta (exigido para o modo Live).
