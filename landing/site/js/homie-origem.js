/*
 * homie-origem.js — identifica de onde veio o visitante (canal, campanha, botão) e prepara os links.
 * - Guarda o primeiro e o último toque em localStorage (sem dados de saúde).
 * - Reescreve os links de WhatsApp (data-wa) com o código de origem.
 * - Leva o objetivo escolhido nos cartões (data-objetivo) para a avaliação.
 * - Mede cliques só com consentimento de cookies de medição (dataLayer), nunca com dados de saúde.
 */
(function () {
  'use strict';
  var C = window.HOMIE_CONFIG || {};
  var KEY = 'homie_origem_v1';
  var PARAMS = ['canal', 'campanha', 'parceiro', 'ref', 'objetivo', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'fbclid'];

  function safeGet(k, store) { try { return JSON.parse((store || localStorage).getItem(k) || 'null'); } catch (e) { return null; } }
  function safeSet(k, v, store) { try { (store || localStorage).setItem(k, JSON.stringify(v)); } catch (e) {} }

  function slug(v) { return String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_-]/g, '_').slice(0, 60); }

  function resolveCanal(p, ref) {
    var c = slug(p.canal);
    if (c && /^[a-z0-9_]{2,30}$/.test(c)) return c;
    var src = slug(p.utm_source);
    if (src && C.utmParaCanal && C.utmParaCanal[src]) return C.utmParaCanal[src];
    if (p.gclid) return 'google_ads';
    if (p.fbclid) return 'meta_ads';
    if (ref) {
      var host = '';
      try { host = new URL(ref).hostname; } catch (e) {}
      if (host && host.indexOf(location.hostname) < 0) {
        var map = C.referrerParaCanal || {};
        for (var k in map) if (host.indexOf(k) >= 0) return map[k];
        return 'organico';
      }
    }
    return C.canalPadrao || 'direto';
  }

  function capture() {
    var q = new URLSearchParams(location.search);
    var p = {};
    PARAMS.forEach(function (k) { var v = q.get(k); if (v) p[k] = String(v).slice(0, 120); });
    var hasNew = Object.keys(p).length > 0;
    var stored = safeGet(KEY) || {};
    var now = Date.now();
    var maxAge = (C.diasAtribuicao || 90) * 864e5;
    var toque = {
      canal: resolveCanal(p, document.referrer),
      campanha: slug(p.campanha || p.utm_campaign) || null,
      parceiro: slug(p.parceiro) || null,
      utm: { source: p.utm_source || null, medium: p.utm_medium || null, campaign: p.utm_campaign || null, content: p.utm_content || null, term: p.utm_term || null },
      gclid: p.gclid || null, fbclid: p.fbclid || null,
      landing: location.pathname, referrer: document.referrer ? String(document.referrer).slice(0, 200) : null,
      em: new Date(now).toISOString()
    };
    if (!stored.primeiro || (now - Date.parse(stored.primeiro.em || 0)) > maxAge) stored.primeiro = toque;
    if (hasNew || !stored.ultimo) stored.ultimo = toque;
    if (p.objetivo) safeSet('homie_objetivo', slug(p.objetivo), sessionStorage);
    if (p.ref) stored.ref_link = slug(p.ref);
    safeSet(KEY, stored);
    return stored;
  }

  var origem = capture();

  function atual() { var o = safeGet(KEY) || origem || {}; return o.ultimo || o.primeiro || { canal: C.canalPadrao || 'direto' }; }

  function codigoRef(ref) {
    var t = atual();
    var parts = ['#' + String(ref || 'LP').toUpperCase(), t.canal || 'direto'];
    if (t.campanha) parts.push(t.campanha);
    return parts.join('.');
  }

  function waUrl(texto) { return 'https://wa.me/' + (C.whatsapp || '') + '?text=' + encodeURIComponent(texto); }

  function consentMedicao() { try { return localStorage.getItem('homie_cookies') === 'all'; } catch (e) { return false; } }

  function track(evento, dados) {
    if (!consentMedicao()) return;
    var t = atual();
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(Object.assign({ event: evento, canal: t.canal, campanha: t.campanha || undefined }, dados || {}));
  }

  function decorate(root) {
    (root || document).querySelectorAll('a[data-wa]').forEach(function (a) {
      var ref = a.getAttribute('data-wa');
      a.setAttribute('href', waUrl('Olá! Quero falar com a equipe da Homie. (' + codigoRef(ref) + ')'));
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');
      a.setAttribute('data-dc-keep', 'href target rel');
    });
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (!a) return;
    var sec = a.closest('section[id]');
    var pos = sec ? sec.id : (a.closest('header') ? 'menu' : a.closest('footer') ? 'rodape' : a.closest('.hh-sticky') ? 'fixo_celular' : 'outro');
    var obj = a.getAttribute('data-objetivo');
    if (obj) safeSet('homie_objetivo', obj, sessionStorage);
    var href = a.getAttribute('href') || '';
    if (a.hasAttribute('data-wa')) track('whatsapp_click', { posicao: pos, ref: a.getAttribute('data-wa') });
    else if (href.indexOf('avaliacao') >= 0) { safeSet('homie_cta', pos, sessionStorage); track('cta_avaliacao_click', { posicao: pos, objetivo: obj || undefined }); }
    else if (href.indexOf('calculadora') >= 0) track('cta_calculadora_click', { posicao: pos });
  }, true);

  document.addEventListener('dc:ready', function () { decorate(); });
  document.addEventListener('dc:render', function () { decorate(); });

  window.HomieOrigem = {
    get: function () { return safeGet(KEY) || origem; },
    atual: atual,
    objetivo: function () { return safeGet('homie_objetivo', sessionStorage); },
    cta: function () { return safeGet('homie_cta', sessionStorage); },
    waUrl: waUrl,
    codigoRef: codigoRef,
    track: track
  };
})();
