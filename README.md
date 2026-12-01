# Homie · Plataforma clínica

Plataforma da Homie, clínica digital multiprofissional (medicina, enfermagem, nutrição, psicologia e educação física), para a jornada do paciente em tratamento de obesidade com GLP-1, construída sobre o WhatsApp, com triagem automatizada, fila médica, teleconsulta embutida, acompanhamento multidisciplinar e conformidade regulatória rastreável.

Protocolo de referência: 7 critérios da OMS (2025), 9 blocos do protocolo clínico, árvore decisória N0–N8 e Diretriz ABESO 2026. Versão do protocolo no código: `homie-v0.1-2026-11`.

> A plataforma e a equipe são da Homie. Parceiros (o primeiro é a Bolt Med) **só encaminham pacientes**: não acessam a plataforma nem o prontuário. Cada paciente tem uma origem (`clinica.canais`: `direto` ou o código do parceiro), e o que é comercial do parceiro (plano, pagamento, entrega do medicamento) é respondido pelo parceiro. A clínica não vende medicamento nem indica farmácia.

> Princípio: o sistema classifica, prioriza e sugere; **quem decide e prescreve é o médico** (Res. CFM 2.454/2026). O paciente não escolhe remédio antes da avaliação.

## Arquitetura

```
Site do parceiro ──► Edge Function intake-site?canal=<parceiro> (questionário + consentimentos + opt-in)
                                             │  mapeia respostas, isola preferência de remédio, roda o motor se completo
Paciente (WhatsApp) ──► Meta Cloud API ──► Edge Function whatsapp-webhook
                                             │  1. alerta (regra) → urgência humana
                                             │  2. consentimento de telessaúde e IA, se o site não coletou
                                             │  3. complemento só do que faltou (+ IA só para interpretar)
                                             │  4. motor de regras N1–N6 → avaliação + tarefa na fila
                                             ▼
                                   Postgres (Supabase, São Paulo) · schema clinica · RLS
                                             ▲
Médico / equipe ──► console/index.html ──────┤  fila por prioridade e SLA, decisão assinada,
                     (supabase-js + RLS)     │  chat com o paciente, vídeo embutido, conformidade
                                             │
pg_cron (15 min) ──► Edge Function agendador ┘  check-ins, reengajamento, presencial quando indicada
```

| Pasta | Conteúdo |
|---|---|
| `supabase/functions/_shared/engine.ts` | Motor de regras (avaliação inicial, retorno, triagem de alerta, titulação) |
| `supabase/functions/_shared/questionarios.ts` | Questionários (triagem inicial e check-in semanal) e interpretação de respostas |
| `supabase/functions/intake-site` | Entrada de pacientes encaminhados por parceiros, um segredo por parceiro (contrato em `docs/INTEGRACAO_SITE.md`) |
| `supabase/functions/_shared/marca.ts` | Nome, contatos, CNES e endereço da clínica (variáveis de ambiente) |
| `supabase/functions/_shared/mapa-site.ts` | De-para dos campos do questionário do parceiro Bolt Med para o motor (ajustar ao schema real) |
| `supabase/functions/whatsapp-webhook` | Recebe a Meta e entrega ao núcleo `_shared/conversa.ts` |
| `supabase/functions/_shared/menu.ts` | Menu do app no WhatsApp: plano, check-in, agenda, sintomas, receita, aprender, evolução, privacidade |
| `supabase/functions/prototipo` + `prototipo/index.html` | Protótipo navegável da jornada |
| `supabase/functions/kanban` + `migrations/..._kanban.sql` | Kanban do funil (listar, reengajar, mover com motivo) |
| `supabase/functions/teleconsulta` | Cria sala (Daily ou Jitsi para dev), registra atendimento, envia link |
| `supabase/functions/agendador` | Seguimentos, retenção e consulta presencial |
| `supabase/functions/painel-api` | Aposentada em 01/12/2026 (responde 410). Substituída por `kanban`; código antigo em `docs/legado/` |
| `supabase/migrations` | Schema, RLS, visões de gestão, seed de referências e questionários |
| `console/index.html` | Console clínico (arquivo único; hospedar em Vercel, Netlify ou GitHub Pages) |
| `docs/` | Fluxograma, matriz de conformidade, cadastro do WhatsApp |

## Protótipo (sem Meta)

Abra `prototipo/index.html` no navegador e informe o token do protótipo no menu lateral (ele não fica no código). O console tem Início (KPIs e prioridades), Tarefas (fila com SLA e decisão médica), Pacientes (tabela ordenável), Kanban, Alertas clínicos, Reengajamento, ficha com gráfico de evolução e o Simulador do site + WhatsApp. O HTML é gerado de `prototipo/console.template.html`. Aba **Kanban do funil**: cada paciente é um card, agrupado por estágio de tratamento ou de engajamento (`clinica.v_kanban`), com a próxima melhor ação para a equipe. A página simula o site, o celular do paciente e o painel do médico, falando com o banco real pela função `prototipo` (só números de teste 55000…, nunca enviados à Meta). O token fica em `clinica.prototipo_config`; troque-o com `update clinica.prototipo_config set token = encode(extensions.gen_random_bytes(18),'hex')`.

## Rodar

```bash
npm test                                   # testes do motor de regras (Node 22+)
node --experimental-strip-types scripts/gerar-seed.ts   # regenera o seed após editar questionários
supabase link --project-ref <ref>
supabase db push                           # aplica as migrations
supabase functions deploy whatsapp-webhook --no-verify-jwt
supabase functions deploy agendador --no-verify-jwt
supabase functions deploy intake-site --no-verify-jwt
# teleconsulta e painel-api aposentadas em 01/12/2026 (publicação automática pelo GitHub Actions)
```

Respostas prontas: editar `conteudo/gerar.py`, rodar `python3 conteudo/gerar.py` e `python3 scripts/gerar-sql-respostas.py`.

Depois: expor o schema `clinica` na API (Dashboard → Settings → API → Exposed schemas), cadastrar os profissionais em `clinica.profissionais` vinculados a usuários do Auth, rodar `supabase/cron.sql` e seguir `docs/WHATSAPP_SETUP.md`.

## Versões

Ver `docs/ROADMAP.md`.

## Próximas entregas (fora do v0.2)

1. Prescrição dentro da ferramenta pelo módulo embutido de uma plataforma integrada ao SNCR (contrato da Homie). Sem integração com farmácia: a receita serve em qualquer farmácia.
2. Jornadas próprias de enfermagem, nutrição, psicologia e educação física (questionários, agenda e conteúdo). Perfis e regras de acesso por profissão já existem (v0.9).
3. Upload de exames por foto/PDF com extração assistida e revisão humana.
4. Transcrição das 15 recomendações ABESO pendentes e revisão do protocolo pelo comitê clínico.
5. Painel de coorte (perda de peso, persistência em 3, 6 e 12 meses) para pesquisa clínica.
