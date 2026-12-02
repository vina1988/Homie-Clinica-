/*
 * Configuração pública da landing. Nada aqui é segredo: chaves secretas ficam só no Supabase.
 * Ajuste os valores marcados com TROCAR antes de publicar.
 */
window.HOMIE_CONFIG = {
  // Função pública de entrada da plataforma (Supabase Edge Function "intake-landing").
  intakeUrl: 'https://bxtyexmhaitxpvhkloeh.supabase.co/functions/v1/intake-landing',

  // Número de WhatsApp conectado à jornada da plataforma (só dígitos, com 55).
  whatsapp: '5511970985331',

  // Chave pública do Cloudflare Turnstile (anti-robô). Widget homie-landing (Cloudflare), chave pública.
  turnstileSiteKey: '0x4AAAAAAGb6nrJxalkUB3Pb',

  // Versão dos textos de consentimento exibidos na página (gravada junto com o aceite).
  versaoConsentimento: 'site-v1-2026-12',

  // Canal padrão quando a origem não é identificada.
  canalPadrao: 'direto',

  // Canais conhecidos (referência). A landing aceita qualquer código no formato a-z0-9_ e o servidor
  // confere na tabela clinica.canais; código desconhecido vira "direto", guardando o valor recebido.
  canais: ['direto', 'bolt', 'meta_ads', 'google_ads', 'organico', 'indicacao', 'empresa', 'wellhub', 'totalpass', 'telavita'],

  // Quando não vem ?canal=, a utm_source decide o canal.
  utmParaCanal: {
    bolt: 'bolt',
    boltsaude: 'bolt',
    facebook: 'meta_ads', instagram: 'meta_ads', meta: 'meta_ads', fb: 'meta_ads', ig: 'meta_ads',
    google: 'google_ads', youtube: 'google_ads',
    indicacao: 'indicacao', paciente: 'indicacao',
    empresa: 'empresa'
  },

  // Quando não há parâmetros, o domínio de quem enviou o visitante decide.
  referrerParaCanal: {
    'boltsaude.com.br': 'bolt',
    'google.': 'organico', 'bing.': 'organico', 'duckduckgo.': 'organico',
    'instagram.com': 'organico', 'facebook.com': 'organico', 'l.facebook.com': 'organico'
  },

  // Quantos dias a origem do primeiro clique vale para atribuição.
  diasAtribuicao: 90
};
