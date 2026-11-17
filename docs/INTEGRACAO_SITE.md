# Contrato de integração: site boltsaude.com.br → plataforma clínica

Documento para o time do site. Versão 0.2 (17/11/2026).

## Quando chamar
No envio final do questionário, **pelo servidor do site** (nunca pelo navegador, porque a chamada leva um segredo).

`POST https://<ref>.supabase.co/functions/v1/intake-site`

Cabeçalhos:
- `Content-Type: application/json`
- `x-bolt-signature: <HMAC-SHA256 do corpo bruto, em hexadecimal, com o segredo SITE_WEBHOOK_SECRET>`

## Corpo
```json
{
  "lead_id": "string única do site",
  "telefone": "5511999999999",
  "nome": "Nome Sobrenome",
  "email": "pessoa@exemplo.com",
  "data_nascimento": "1984-05-02",
  "consentimentos": {
    "lgpd_dados_saude": true,
    "telessaude": true,
    "uso_ia": true,
    "comunicacao_whatsapp": true,
    "versao_termos": "v1-2026-12",
    "aceito_em": "2026-12-01T13:00:00-03:00",
    "ip": "200.0.0.1"
  },
  "respostas": { "idade": 42, "sexo": "F", "peso": 98.5, "altura": 165, "comorbidades": ["has","pre_diabetes"] }
}
```

`lgpd_dados_saude` e `comunicacao_whatsapp` são obrigatórios: sem eles a função responde 422. O opt-in de WhatsApp precisa ser uma caixa própria, desmarcada por padrão, porque a primeira mensagem é iniciada pela empresa.

## Campos do questionário
A lista de nomes aceitos está em `supabase/functions/_shared/mapa-site.ts` e é **provisória** até recebermos o schema real. Campos não mapeados são guardados, não descartados. Tudo o que o site não coletar e o motor exigir é perguntado no WhatsApp; quanto mais o site coletar, menor o complemento.

Para o médico revisar sem complemento, o site precisa coletar no mínimo: idade, sexo, peso, altura, gestação/lactação/planejamento de gravidez (mulheres até 55 anos), comorbidades, os bloqueios e critérios fora do fluxo do bloco 2, PHQ-9, SCOFF e AUDIT-C (e SARC-F a partir de 60 anos).

## Regra regulatória para o site
**Não perguntar preferência de medicamento antes da avaliação médica.** Se o site enviar `preferencia_medicamento`, `medicamento_desejado` ou `plano_escolhido_medicamento`, a plataforma isola o campo (não chega ao motor nem ao médico) e grava um registro de auditoria. Preço do serviço pode aparecer antes; a escolha do remédio, só depois da consulta.

## Resposta
```json
{ "paciente_id": "uuid", "itens_faltantes": ["gestante","phq9_1"], "avaliacao": null }
```
Se `itens_faltantes` vier vazio, a avaliação já foi para a fila médica e `avaliacao` traz a rota.
