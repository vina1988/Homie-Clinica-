# Publica as funções da plataforma no Supabase a partir do seu computador (Windows / PowerShell).
# Pré-requisito: Node.js 18+ instalado. Rode na pasta do repositório: .\scripts\publicar-funcoes.ps1
# Na primeira vez, o comando "login" abre o navegador para você entrar na sua conta do Supabase.
$ErrorActionPreference = "Stop"
$ref = "bxtyexmhaitxpvhkloeh"

npx -y supabase@latest login
npx -y supabase@latest link --project-ref $ref

# Funções chamadas pelo protótipo e pelo WhatsApp (autenticação própria: token do protótipo, assinatura da Meta ou do parceiro)
$semJwt = @("prototipo", "kanban", "prontuario", "seguimento", "whatsapp-webhook", "intake-site", "agendador")
foreach ($f in $semJwt) {
  Write-Host "Publicando $f..."
  npx -y supabase@latest functions deploy $f --project-ref $ref --no-verify-jwt
}
# Funções do console de produção (exigem login do profissional)
foreach ($f in @()) {  # teleconsulta e painel-api aposentadas em 01/12/2026
  Write-Host "Publicando $f..."
  npx -y supabase@latest functions deploy $f --project-ref $ref
}
Write-Host "Pronto. Abra prototipo/index.html e informe o token no menu lateral."
