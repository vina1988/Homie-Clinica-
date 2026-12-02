# Contrato · intake-landing (landing → plataforma)

Versão 1 · 01/12/2026

`POST https://bxtyexmhaitxpvhkloeh.supabase.co/functions/v1/intake-landing`
`Content-Type: application/json` · só aceita `Origin` listada em `ALLOWED_ORIGINS`.

## 1. Avaliação (vira paciente)

```json
{
  "tipo": "avaliacao",
  "turnstile_token": "…",
  "versao_consentimento": "site-v1-2026-12",
  "pagina": "/avaliacao-4.html",
  "paciente": { "nome": "Maria Souza", "email": "maria@exemplo.com", "whatsapp": "11999998888", "nascimento": "12/03/1984" },
  "respostas": {
    "objetivos": ["Perder peso e manter"],
    "altura_cm": "168", "peso_kg": "92",
    "condicoes": ["hipertensao"],
    "gestacao": "nao",
    "medicamentos_em_uso": "losartana 50 mg",
    "sem_exames": false, "exames_pelo_whatsapp": true,
    "pressao_casa": "13 por 8"
  },
  "consentimentos": { "lgpd_saude": true, "telemedicina": true, "whatsapp": true, "termos": true },
  "origem": {
    "primeiro": { "canal": "bolt", "campanha": "lancamento_dez26", "utm": { "source": "bolt", "medium": "encaminhamento", "campaign": "lancamento_dez26" }, "landing": "/", "referrer": "https://boltsaude.com.br/", "em": "2026-12-07T13:02:11Z" },
    "ultimo":   { "canal": "bolt", "campanha": "lancamento_dez26", "…": "…" },
    "ref_link": null, "objetivo": "exames", "cta": "para-quem"
  }
}
```

Validações no servidor: nome; WhatsApp com 10 a 13 dígitos; `lgpd_saude`, `telemedicina` e `termos` verdadeiros; Turnstile; até 6 envios por IP a cada 10 minutos; corpo de até 20 KB.

Resposta: `200 { "ok": true, "codigo": "HM-4F2K7" }`

O servidor:
1. gera o código HM (`clinica.gerar_codigo_avaliacao()`);
2. grava a origem em `clinica.origens` (canal conferido em `clinica.canais`; desconhecido vira `direto` e fica em `canal_recebido`);
3. chama `receberSite(...)` com:

```ts
receberSite({
  canal: "bolt",                 // conferido
  origem_codigo: "HM-4F2K7",
  enviar_boas_vindas: false,     // sem pagamento na Meta: o paciente abre a conversa
  telefone: "5511999998888",
  nome, email, nascimento,
  respostas: mapearRespostasLanding(respostas),   // _shared/mapa-landing.ts
  consentimentos: { lgpd_saude, telemedicina, termos, whatsapp_optin, versao, coletado_em, coletado_por: "landing" },
})
```

**Ajuste necessário em `receberSite`:** aceitar `canal` (hoje vem pela query `?canal=` da `intake-site`), `origem_codigo`, `enviar_boas_vindas` (pular o modelo quando `false`) e devolver `paciente_id`. A preferência de medicamento continua isolada/ausente: a landing não pergunta.

## 2. Contato da calculadora (não vira paciente)

```json
{
  "tipo": "lead_calculadora",
  "turnstile_token": "…",
  "lead": {
    "nome": "João", "email": "joao@exemplo.com", "whatsapp": "",
    "situacao": "pensando_parar",
    "consentimentos": { "resumo": true, "conteudo": false },
    "entradas": { "sex": "M", "dur": 9, "age": 47, "ht": 176, "w0": 112, "wn": 96 }
  },
  "origem": { "…": "…" }
}
```

Grava em `clinica.leads_calculadora` (exclusão automática em 12 meses) e em `clinica.origens` (`tipo = lead_calculadora`). O envio do resumo por e-mail (Resend) fica para a próxima versão.

## 3. Erros

| Status | Quando |
|---|---|
| 400 | JSON inválido ou `tipo` desconhecido |
| 403 | Origem não permitida ou Turnstile falhou |
| 413 | Corpo acima de 20 KB |
| 422 | Campos ou consentimentos obrigatórios ausentes |
| 429 | Limite de envios por IP |
| 500 | Falha interna (ver logs da função) |

Na landing, qualquer erro no envio da avaliação mostra a alternativa de falar com a equipe pelo WhatsApp, com o código `#AVALIACAO-ERRO`.
