#!/usr/bin/env bash
# Publica as funções no Supabase (macOS/Linux). Pré-requisito: Node.js 18+. Rode na pasta do repositório.
set -e
REF=bxtyexmhaitxpvhkloeh
npx -y supabase@latest login
npx -y supabase@latest link --project-ref "$REF"
for f in prototipo kanban prontuario seguimento whatsapp-webhook intake-site agendador; do
  npx -y supabase@latest functions deploy "$f" --project-ref "$REF" --no-verify-jwt
done
for f in; do  # teleconsulta e painel-api aposentadas em 01/12/2026 npx -y supabase@latest functions deploy "$f" --project-ref "$REF"; done
echo "Pronto."
