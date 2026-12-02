/*
 * homie-intake.js — envia a avaliação e os contatos da calculadora e das ferramentas para a plataforma (função intake-landing).
 * Usa o Cloudflare Turnstile para barrar robôs. Se o envio falhar, oferece o WhatsApp como alternativa.
 */
(function () {
  'use strict';
  var C = window.HOMIE_CONFIG || {};
  var tsReady = null;

  function loadTurnstile() {
    if (tsReady) return tsReady;
    tsReady = new Promise(function (resolve) {
      if (!C.turnstileSiteKey || /TROCAR/.test(C.turnstileSiteKey)) return resolve(null);
      window.__homieTsLoaded = function () { resolve(window.turnstile || null); };
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__homieTsLoaded';
      s.async = true; s.defer = true;
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
    return tsReady;
  }

  function token() {
    return loadTurnstile().then(function (ts) {
      if (!ts) return null;
      return new Promise(function (resolve) {
        var box = document.getElementById('homie-ts');
        if (!box) { box = document.createElement('div'); box.id = 'homie-ts'; box.style.cssText = 'position:fixed;bottom:8px;right:8px;z-index:50'; document.body.appendChild(box); }
        box.innerHTML = '';
        ts.render(box, {
          sitekey: C.turnstileSiteKey, appearance: 'interaction-only', language: 'pt-br',
          callback: function (t) { resolve(t); }, 'error-callback': function () { resolve(null); }, 'timeout-callback': function () { resolve(null); }
        });
      });
    });
  }

  function origem() {
    var O = window.HomieOrigem;
    if (!O) return {};
    var o = O.get() || {};
    return { primeiro: o.primeiro || null, ultimo: o.ultimo || null, ref_link: o.ref_link || null, objetivo: O.objetivo() || null, cta: O.cta() || null };
  }

  function post(body) {
    return token().then(function (t) {
      body.turnstile_token = t;
      body.versao_consentimento = C.versaoConsentimento;
      body.pagina = location.pathname;
      return fetch(C.intakeUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j.ok) { var e = new Error(j.erro || ('HTTP ' + r.status)); e.status = r.status; throw e; }
        return j;
      });
    });
  }

  window.HomieIntake = {
    enviarAvaliacao: function (paciente, respostas, consentimentos) {
      return post({ tipo: 'avaliacao', paciente: paciente, respostas: respostas, consentimentos: consentimentos, origem: origem() });
    },
    enviarLead: function (lead) {
      var body = { tipo: 'lead_calculadora', lead: lead, origem: origem() };
      return post(body).then(function (j) {
        if (window.HomieOrigem) window.HomieOrigem.track('calculadora_lead_enviado', {});
        return j;
      });  // a tela só confirma depois da resposta; em caso de erro, a página oferece tentar de novo ou o WhatsApp
    },
    // Ferramentas educativas (página ferramentas.html): ferramenta = imc | gasto | proteina | passos | hba1c | caneta
    enviarLeadFerramenta: function (lead) {
      var body = { tipo: 'lead_ferramenta', lead: lead, origem: origem() };
      return post(body).then(function (j) {
        if (window.HomieOrigem) window.HomieOrigem.track('ferramenta_lead_enviado', { ferramenta: lead.ferramenta });
        return j;
      });
    }
  };
})();
