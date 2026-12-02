/*
 * homie-funnel.js — liga as telas do funil de avaliação.
 * - Guarda as respostas de cada passo na sessão do navegador (some ao fechar a aba).
 * - Passo 1: marca o objetivo vindo do cartão clicado na página inicial.
 * - Passo 4: envia tudo para a plataforma e leva à confirmação com o código HM.
 * - Confirmação: mostra o código e prepara o botão do WhatsApp com ele.
 */
(function () {
  'use strict';
  var KEY = 'homie_avaliacao_v1';
  function load() { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } }
  function save(d) { try { sessionStorage.setItem(KEY, JSON.stringify(d)); } catch (e) {} }
  var page = document.body.getAttribute('data-pagina') || '';

  function collect(form) {
    var d = load();
    var groups = {};
    form.querySelectorAll('input[name], textarea[name], select[name]').forEach(function (el) {
      var n = el.name;
      if (el.type === 'checkbox') {
        if (n === 'sem_exames') { d[n] = el.checked; return; }
        groups[n] = groups[n] || [];
        if (el.checked) groups[n].push(el.value);
      } else if (el.type === 'radio') {
        if (el.checked) d[n] = el.value;
      } else {
        d[n] = el.value;
      }
    });
    Object.keys(groups).forEach(function (n) { d[n] = groups[n]; });
    save(d);
  }

  function restore(form) {
    var d = load();
    form.querySelectorAll('input[name], textarea[name], select[name]').forEach(function (el) {
      var v = d[el.name];
      if (v == null) return;
      if (el.type === 'checkbox') el.checked = Array.isArray(v) ? v.indexOf(el.value) >= 0 : !!v;
      else if (el.type === 'radio') el.checked = el.value === v;
      else if (!el.value) el.value = v;
    });
  }

  var MAPA_OBJETIVO = {
    efeito_sanfona: 'Perder peso e manter', sem_tempo: 'Perder peso e manter', inicio_tratamento: 'Perder peso e manter',
    manutencao: 'Perder peso e manter', exames: 'Entender meus exames', fome_emocional: 'Ansiedade e fome emocional', alimentacao: 'Comer melhor'
  };

  function note(after, text, erro) {
    var p = document.createElement('p');
    p.setAttribute('role', erro ? 'alert' : 'status');
    p.style.cssText = 'margin:8px 0 0;font-size:14px;color:' + (erro ? '#A1262C' : '#0B6E62');
    p.textContent = text;
    after.insertAdjacentElement('afterend', p);
    return p;
  }

  document.addEventListener('dc:ready', function () {
    var app = document.getElementById('app');
    restore(app);
    app.addEventListener('input', function () { collect(app); });
    app.addEventListener('change', function () { collect(app); });

    if (page === 'avaliacao-1') {
      var obj = window.HomieOrigem && window.HomieOrigem.objetivo();
      var alvo = obj && MAPA_OBJETIVO[obj];
      if (alvo && alvo !== 'Perder peso e manter') {
        app.querySelectorAll('button[aria-pressed]').forEach(function (b) {
          if (b.textContent.indexOf(alvo) >= 0 && b.getAttribute('aria-pressed') !== 'true') b.click();
        });
      }
      if (window.HomieOrigem) window.HomieOrigem.track('avaliacao_inicio', { objetivo: obj || undefined });
    }
    if (page.indexOf('avaliacao-') === 0 && window.HomieOrigem) window.HomieOrigem.track('avaliacao_passo', { passo: page.replace('avaliacao-', '') });

    app.addEventListener('click', function (e) {
      var a = e.target.closest('a, button');
      if (!a) return;

      if (page === 'avaliacao-1' && a.tagName === 'A' && /avaliacao-2/.test(a.getAttribute('href') || '')) {
        var d = load();
        d.objetivos = Array.prototype.map.call(app.querySelectorAll('button[aria-pressed="true"]'), function (b) { return b.textContent.replace('✓', '').trim(); });
        save(d);
      }

      if (a.getAttribute('data-acao') === 'enviar-exames') {
        e.preventDefault();
        var d2 = load(); d2.exames_pelo_whatsapp = true; save(d2);
        if (!a.__avisado) { a.__avisado = true; note(a, 'Pronto: depois de enviar a avaliação, você manda as fotos ou PDFs pela conversa no WhatsApp.'); }
      }

      if (a.getAttribute('data-acao') === 'enviar-avaliacao') {
        e.preventDefault();
        if (a.__enviando) return;
        collect(app);
        var st = (window.__dcInstance && window.__dcInstance.state) || {};
        var dd = load();
        var paciente = { nome: (dd.nome || '').trim(), email: (dd.email || '').trim(), whatsapp: String(dd.whatsapp || '').replace(/\D/g, ''), nascimento: dd.nascimento || '' };
        if (!paciente.nome || paciente.whatsapp.length < 10) { note(a, 'Preencha o nome completo e o WhatsApp com DDD.', true); return; }
        var respostas = {
          objetivos: dd.objetivos || [], altura_cm: dd.altura_cm || null, peso_kg: dd.peso_kg || null,
          condicoes: dd.condicoes || [], gestacao: dd.gestacao || null, medicamentos_em_uso: dd.medicamentos_em_uso || '',
          sem_exames: !!dd.sem_exames, exames_pelo_whatsapp: !!dd.exames_pelo_whatsapp, pressao_casa: dd.pressao_casa || ''
        };
        var consent = { lgpd_saude: !!st.c1, telemedicina: !!st.c2, whatsapp: !!st.c3, termos: !!st.c4 };
        a.__enviando = true;
        var label = a.textContent; a.textContent = 'Enviando…';
        window.HomieIntake.enviarAvaliacao(paciente, respostas, consent).then(function (r) {
          if (window.HomieOrigem) window.HomieOrigem.track('avaliacao_enviada', {});
          try { sessionStorage.removeItem(KEY); } catch (x) {}
          location.href = 'confirmacao.html?codigo=' + encodeURIComponent(r.codigo);
        }).catch(function () {
          a.__enviando = false; a.textContent = label;
          var wa = window.HomieOrigem ? window.HomieOrigem.waUrl('Olá! Tentei enviar minha avaliação pelo site e não consegui. (' + window.HomieOrigem.codigoRef('AVALIACAO-ERRO') + ')') : '#';
          var p = note(a, 'Não conseguimos enviar agora. Tente de novo em instantes ou ', true);
          var l = document.createElement('a'); l.href = wa; l.target = '_blank'; l.rel = 'noopener'; l.textContent = 'fale com a equipe no WhatsApp.';
          p.appendChild(l);
        });
      }
    });
  });

  function aplicarCodigo() {
    if (page !== 'confirmacao') return;
    var cod = new URLSearchParams(location.search).get('codigo') || '';
    if (!/^HM-[A-Z0-9]{5}$/.test(cod)) return;
    document.querySelectorAll('[data-codigo]').forEach(function (el) { if (el.textContent !== cod) el.textContent = cod; });
    document.querySelectorAll('a[data-wa-codigo]').forEach(function (a) {
      var url = window.HomieOrigem.waUrl('Oi! Meu código de avaliação é ' + cod + '.');
      if (a.getAttribute('href') !== url) a.setAttribute('href', url);
      a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener');
      a.setAttribute('data-dc-keep', 'href target rel');
    });
  }
  document.addEventListener('dc:ready', aplicarCodigo);
  document.addEventListener('dc:render', aplicarCodigo);
})();
