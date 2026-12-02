# Canais, campanhas e códigos de origem

## Parâmetros aceitos na landing

| Parâmetro | Para quê | Exemplo |
|---|---|---|
| `canal` | Canal de origem (prevalece sobre o resto) | `bolt` |
| `campanha` | Campanha interna (se ausente, usa `utm_campaign`) | `lancamento_dez26` |
| `parceiro` | Subdivisão do parceiro (ex.: unidade, empresa) | `bolt_sp` |
| `objetivo` | Pré-marca o objetivo na avaliação | `exames` |
| `ref` | Código do link/peça | `QR-FOLDER-01` |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` | Padrão de mercado | `instagram`, `cpc` |
| `gclid`, `fbclid` | Clique de anúncio do Google e da Meta (definem o canal se não houver outro) | automático |

Ordem de decisão do canal: `canal` → `utm_source` (tabela em `site/js/config.js`) → `gclid`/`fbclid` → domínio de quem enviou → `direto`. O servidor confere o canal em `clinica.canais`; código desconhecido vira `direto`, guardando o valor recebido.

Atribuição: guarda o **primeiro toque** (90 dias) e o **último toque**. Os dois vão para a plataforma.

## Canais cadastrados (migração v1)

| Código | Nome | Tipo | Ativo | Como entra |
|---|---|---|---|---|
| `direto` | Site Homie (direto) | próprio | sim | landing |
| `bolt` | Bolt Med (encaminhamento) | parceiro encaminhador | sim | `intake-site?canal=bolt` (assinado, já existe) ou link para a landing |
| `meta_ads` | Mídia paga Meta | mídia | sim | landing |
| `google_ads` | Mídia paga Google | mídia | sim | landing |
| `organico` | Busca e redes | mídia | sim | landing |
| `indicacao` | Indicação de paciente | indicação | sim | landing |
| `empresa` | Empresas (B2B) | empresa | não | landing |
| `wellhub`, `totalpass`, `telavita` | Parcerias de cuidado | parceiro de cuidado | não | landing |

Novo parceiro: `insert into clinica.canais (codigo, nome, tipo, ativo, entrada) values ('novo', 'Nome', 'parceiro_encaminhador', true, 'landing');` e, se ele tiver questionário próprio, um segredo novo na `intake-site`.

## Links prontos

- Bolt → landing: `https://homiesaude.healthops.com.br/?canal=bolt&campanha=lancamento_dez26&utm_source=bolt&utm_medium=encaminhamento&utm_campaign=lancamento_dez26`
- Atalho neutro: `https://homiesaude.healthops.com.br/p/lancamento` (redireciona para o link acima). O endereço visível não cita o parceiro; a atribuição ao canal `bolt` acontece por dentro (sem vínculo público).
- Instagram pago: `…/?canal=meta_ads&utm_source=instagram&utm_medium=cpc&utm_campaign=meta_lancamento&utm_content=video_15s`
- Google pago: `…/?canal=google_ads&utm_source=google&utm_medium=cpc&utm_campaign=google_marca`
- Calculadora em post: `…/calculadora.html?canal=organico&utm_source=instagram&utm_medium=post`

Use `ferramentas/gerador-de-links.html` para montar os demais.

## Códigos que chegam no WhatsApp

| Formato | Origem | Exemplo |
|---|---|---|
| `HM-XXXXX` | Avaliação enviada pelo site | "Oi! Meu código de avaliação é HM-4F2K7." |
| `#BOTAO.canal[.campanha]` | Botão de WhatsApp da landing ou link gerado | "(#LP-HERO.bolt.lancamento_dez26)" |

Botões da landing: `LP-HERO` (topo), `LP-MENU` (menu), `LP-REEMBOLSO` ("Verificar meu plano"), `LP-CTAFINAL` (faixa final), `LP-RODAPE` (rodapé), `AVALIACAO-ERRO` (falha no envio), `PAGAMENTO-NAO-SEGUIR`.

## Bolt: regras do canal

- A landing **não mostra** a marca Bolt: o parâmetro `canal=bolt` é invisível ao paciente e serve só para atribuição.
- A Bolt pode dizer no site dela algo como "atendimento clínico pela Homie, clínica independente", sem prometer tratamento ou medicamento.
- Retorno à Bolt só dos eventos de `clinica.canais.retorno_permitido`, com consentimento específico do paciente. Nunca conduta, prescrição ou dado clínico.
- A remuneração entre as partes não pode depender de prescrição, venda de medicamento ou farmácia (Código de Ética Médica, art. 68). Validar com o advogado.
