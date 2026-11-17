#!/usr/bin/env bash
# Cria milestones (uma por versão do ROADMAP) e as issues da v0.3 e v0.4 no repositório atual.
# Uso: gh auth login && bash scripts/github-setup.sh
set -euo pipefail
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)

ms() { gh api "repos/$REPO/milestones" -f title="$1" -f due_on="$2" -f description="$3" >/dev/null && echo "milestone: $1"; }
ms "v0.3 Infraestrutura"         "2026-11-22T23:59:00Z" "Banco, funções, repo, console, número de teste"
ms "v0.4 Calibração clínica"     "2026-11-29T23:59:00Z" "Casos sintéticos, concordância, jurídico, site"
ms "v1.0 Piloto"                 "2026-12-06T23:59:00Z" "50 a 100 pacientes reais"
ms "v1.1 Lançamento controlado"  "2026-12-20T23:59:00Z" "Limite de volume, capacidade, alertas"
ms "v1.2 Festas"                 "2027-01-04T23:59:00Z" "Plantão"
ms "v1.3 Escala"                 "2027-01-31T23:59:00Z" "Multidisciplinar, exames, prescrição"
ms "v1.4 Retenção"               "2027-02-28T23:59:00Z" "Coorte e manutenção"

for l in "infra" "clinico" "regulatorio" "whatsapp" "site" "console"; do gh label create "$l" --force >/dev/null; done

issue() { gh issue create --title "$1" --milestone "$2" --label "$3" --body "$4" >/dev/null && echo "issue: $1"; }
issue "Aplicar migrations e expor schema clinica" "v0.3 Infraestrutura" infra "Rodar supabase db push e o advisor de segurança."
issue "Publicar Edge Functions e segredos" "v0.3 Infraestrutura" infra "whatsapp-webhook, intake-site, agendador, teleconsulta, painel-api."
issue "Hospedar console e cadastrar profissionais" "v0.3 Infraestrutura" console "Vincular usuários do Auth a clinica.profissionais."
issue "App Meta com número de teste e 9 templates" "v0.3 Infraestrutura" whatsapp "Ver docs/WHATSAPP_SETUP.md."
issue "Agendar cron do agendador" "v0.3 Infraestrutura" infra "supabase/cron.sql"
issue "Biblioteca de 30 casos sintéticos" "v0.4 Calibração clínica" clinico "Cobrir as 5 rotas e os cenários do bloco 4."
issue "Sessão de calibração médico × motor" "v0.4 Calibração clínica" clinico "Meta: concordância ≥ 90% nas rotas."
issue "Transcrever 15 recomendações ABESO pendentes" "v0.4 Calibração clínica" clinico "Começar por R13, R16, R19."
issue "Revisão jurídica de termos e parecer sobre 180 dias" "v0.4 Calibração clínica" regulatorio "Termos, privacidade, telessaúde, IA."
issue "Mapear schema real do questionário do site" "v0.4 Calibração clínica" site "Ajustar mapa-site.ts e tirar a pergunta de preferência de remédio."
issue "Escolher plataforma de prescrição e vídeo de produção" "v0.4 Calibração clínica" clinico "Memed, Nexodata ou AIOS; Daily ou vídeo do prontuário."
