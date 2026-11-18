# Contrato de integração: parceiro → Homie

Documento para o time técnico de cada parceiro que encaminha pacientes. Versão 0.3 (17/11/2026). O primeiro parceiro é a Bolt Med (canal `bolt`).

## Princípios
- O paciente encaminhado passa a ser **paciente da Homie**. A Homie é a responsável pelo tratamento dos dados de saúde e pelo prontuário.
- O parceiro **não acessa** a plataforma. Retorno ao parceiro, se o contrato prever, se limita aos eventos de `clinica.canais.retorno_permitido` (consulta realizada, não elegível, encerrado), com consentimento específico do paciente. Nunca conduta, prescrição, exames ou dado clínico.
- A remuneração da Homie pelo parceiro não pode depender de prescrição ou venda de medicamento, e nenhuma das partes direciona a receita para farmácia específica (Res. CFM 2.299/2021; Código de Ética Médica, art. 68).

## Quando chamar
No envio final do questionário, **pelo servidor do parceiro** (nunca pelo navegador, porque a chamada leva um segredo).

`POST https://<ref>.supabase.co/functions/v1/intake-site?canal=<codigo-do-parceiro>`

Cabeçalhos:
- `Content-Type: application/json`
- `x-homie-signature: <HMAC-SHA256 do corpo bruto, em hexadecimal, com o segredo do parceiro>`

Cada parceiro tem o seu segredo, guardado na variável indicada em `clinica.canais.segredo_env` (para a Bolt Med, `WEBHOOK_SECRET_BOLT`). Canal desconhecido ou inativo responde 404.

## Corpo
```json
{
  "lead_id": "string única do parceiro",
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

`lgpd_dados_saude` e `comunicacao_whatsapp` são obrigatórios: sem eles a função responde 422. Os termos aceitos no site do parceiro precisam **nomear a Homie** como responsável pelo tratamento dos dados de saúde e pela comunicação no WhatsApp. O opt-in de WhatsApp precisa ser uma caixa própria, desmarcada por padrão, porque a primeira mensagem é iniciada pela Homie.

## Origem do paciente
A origem é gravada na primeira entrada (`pacientes.canal`, `codigo_encaminhamento` = `lead_id`). Se o telefone já for paciente da Homie, a origem original é mantida e o novo encaminhamento fica na auditoria.

## Alternativa: planilha do Google

Se o parceiro grava o quiz numa planilha do Google, o script `integracoes/google-sheets-para-homie.gs` envia cada linha nova para esta mesma função, assinada. O de-para das colunas `q_*` do quiz da Bolt (recebidas em 18/11/2026) está em `mapa-site.ts`. A planilha precisa ter colunas de consentimento (`consent_lgpd_saude`, `consent_whatsapp`, `consent_telessaude`, `consent_ia`, `consent_versao`, `consent_aceito_em`), senão nenhuma linha é enviada.

## Campos do questionário
A lista de nomes aceitos para a Bolt Med está em `supabase/functions/_shared/mapa-site.ts` e é **provisória** até recebermos o schema real. Campos não mapeados são guardados, não descartados. Tudo o que o parceiro não coletar e o motor exigir é perguntado no WhatsApp.

Para o médico revisar sem complemento, o questionário precisa coletar no mínimo: idade, sexo, peso, altura, gestação/lactação/planejamento de gravidez (mulheres até 55 anos), comorbidades, os bloqueios e critérios fora do fluxo do bloco 2, PHQ-9, SCOFF e AUDIT-C (e SARC-F a partir de 60 anos).

## Regra regulatória para o parceiro
**Não perguntar preferência de medicamento antes da avaliação médica.** Se o parceiro enviar `preferencia_medicamento`, `medicamento_desejado` ou `plano_escolhido_medicamento`, a plataforma isola o campo (não chega ao motor nem ao médico) e grava um registro de auditoria.

## Resposta
```json
{ "paciente_id": "uuid", "itens_faltantes": ["gestante","phq9_1"], "avaliacao": null }
```
Se `itens_faltantes` vier vazio, a avaliação já foi para a fila médica e `avaliacao` traz a rota.
