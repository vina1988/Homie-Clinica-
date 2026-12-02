# Pendências e riscos antes de divulgar

1. **Transparência sobre IA (prioridade).** A memória do projeto registra que nutrição, educação física e saúde mental serão jornadas regidas por agentes de IA, com validação humana no início, e que a Homie será explícita sobre isso. A landing ainda fala em "equipe multiprofissional" e mostra a "Equipe de saúde" dando orientação alimentar. Ajustar textos (topo, equipe, planos, conversa de exemplo, FAQ e política de privacidade) para dizer o que é humano e o que é assistido por IA, em linha com a Resolução CFM 2.454/2026 e o CDC. Sem isso, a página promete algo diferente do serviço.
2. **"Clínica independente" e "sem vínculo comercial com farmácias ou laboratórios".** Precisa ser verdade nos contratos com a AIOS/Bolt e com qualquer farmácia. Validar com o advogado antes de publicar.
3. **Cobrança.** A tela de pagamento é modelo: falta o meio de pagamento (gateway), a emissão de nota fiscal e a regra de estorno.
4. **Envio de exames.** Hoje o paciente envia pelo WhatsApp depois da avaliação. Upload no site exige armazenamento com controle de acesso (Storage privado) e entra numa próxima versão.
5. **Resumo da calculadora.** O contato é gravado, mas o e-mail com o resumo ainda não sai (Resend). Até lá, não prometer prazo de envio.
6. **Projeto Supabase com nome "Bolt Med Brasil – Jornada Clínica".** Renomear para "Homie – Plataforma Clínica" e revisar textos e modelos que citam a Bolt.
7. **Número de WhatsApp.** +55 11 97098-5331 está na jornada. Se for o mesmo número usado pelo produto de afastados, quem escrever por outro motivo cai na triagem da clínica.
8. **Dados de saúde na calculadora.** Peso, altura e tempo de tratamento são dado de saúde: base em consentimento, exclusão em 12 meses (agendar o `pg_cron` da migração).
9. **Prazos e preços.** R$ 199 / R$ 249 / R$ 449 e os prazos (48 h, 2 h úteis, 30 min, 72 h) são hipotéticos. Publicar só o que a escala garante; o de 30 minutos para sinais de alerta é o mais arriscado.
10. **Endereço e registros.** Atualizar sede, CREMERJ e CNES no rodapé.

## Textos legais mínimos (incluídos em 01/12/2026)
| Texto | Onde | Norma |
|---|---|---|
| Uso de IA revisada pela equipe, decisão clínica médica, direito de pedir humano e recusar IA | Equipe, FAQ, rodapé, chat, consentimento (avaliação 4), privacidade §6, termos | Res. CFM 2.454/2026 (vigente desde 26/08/2026); CDC art. 6º III; LGPD art. 20 |
| Desistência em 7 dias com devolução integral | Planos, termos, cancelamento | CDC art. 49; Decreto 7.962/2013 art. 5º |
| E-mail de contato + endereço físico | Rodapé de todas as páginas | Decreto 7.962/2013 art. 2º II |
| Identificação do encarregado (nome + contato) | Rodapé | LGPD art. 41 §1º |

Placeholders a preencher antes de publicar: [ENDEREÇO DA SEDE] (calculadora e páginas legais), CREMERJ nº, CNES nº.

Preenchidos em 01/12/2026: contato `contato.homie@healthops.com.br`; encarregado de dados Vinicius Moura Vieira, `privacidade.homie@healthops.com.br`. Os dois endereços são regras de encaminhamento do Email Routing da Cloudflare (zona healthops.com.br) para a caixa já verificada do diretor. Pendente: designar o substituto do encarregado (Res. CD/ANPD nº 18/2024).

## Evoluções futuras (mapeadas em 01/12/2026)

Fora do lançamento. Lista completa, versão-alvo e dependências em `docs/ROADMAP.md`, seção "Evoluções futuras mapeadas". Para a landing: página "Ferramentas", verificador de medicamento falsificado, jornada em linha do tempo no WhatsApp, verificador de reembolso, calculadora de custo real, pré-avaliação, documentos legais separados e página "Para empresas". Toda tela nova entra pelo canvas, e o site é regenerado com `ferramentas/gerar-site.py`.
