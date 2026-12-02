/*
 * dc-lite.js — motor mínimo para rodar as telas desenhadas no canvas (formato .dc.html) como site estático.
 * Suporta exatamente o que as telas usam: {{caminho}} em texto e atributos, <sc-if>, <sc-for>,
 * eventos onClick/onChange, ref, checked/value controlados e a classe Component extends DCLogic.
 * Atualiza a página por comparação de DOM (não recria nós), para não reiniciar animações nem perder foco.
 */
(function () {
  'use strict';

  var HOLE_ALL = /^\s*\{\{\s*([\w.$]+)\s*\}\}\s*$/;
  var HOLE = /\{\{\s*([\w.$]+)\s*\}\}/g;
  var SVG_NS = 'http://www.w3.org/2000/svg';

  function lookup(scope, path) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    var parts = path.split('.');
    var v = scope;
    for (var i = 0; i < parts.length; i++) {
      if (v == null) return undefined;
      v = v[parts[i]];
    }
    return v;
  }

  function interp(str, scope) {
    return str.replace(HOLE, function (_, p) {
      var v = lookup(scope, p);
      return v == null || v === false ? '' : String(v);
    });
  }

  function DCLogic(props) {
    this.props = props || {};
    this.state = {};
  }
  DCLogic.prototype.setState = function (patch, cb) {
    var next = typeof patch === 'function' ? patch(this.state) : patch;
    var prev = this.state;
    this.state = Object.assign({}, this.state, next);
    if (this.__mount) this.__mount.render(prev);
    if (cb) cb();
  };
  DCLogic.prototype.forceUpdate = function () { if (this.__mount) this.__mount.render(this.state); };

  // ---- build a fresh DOM tree from the template for the current values ----
  function build(tplNode, scope, inSvg, out) {
    for (var n = tplNode.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        out.appendChild(document.createTextNode(interp(n.nodeValue, scope)));
        continue;
      }
      if (n.nodeType !== 1) continue;
      var tag = n.tagName.toLowerCase();
      if (tag === 'sc-if') {
        if (lookup(scope, (n.getAttribute('value') || '').replace(/[{}\s]/g, ''))) build(n, scope, inSvg, out);
        continue;
      }
      if (tag === 'sc-for') {
        var list = lookup(scope, (n.getAttribute('list') || '').replace(/[{}\s]/g, '')) || [];
        var as = n.getAttribute('as') || 'item';
        for (var i = 0; i < list.length; i++) {
          var sub = Object.create(scope);
          sub[as] = list[i];
          sub.$index = i;
          build(n, sub, inSvg, out);
        }
        continue;
      }
      if (tag === 'helmet' || tag === 'script' && n.getAttribute('type') === 'text/x-dc') continue;
      var svg = inSvg || tag === 'svg';
      var el = svg ? document.createElementNS(SVG_NS, n.tagName) : document.createElement(tag);
      el.__h = {};
      el.__p = {};
      for (var a = 0; a < n.attributes.length; a++) {
        var at = n.attributes[a];
        var name = at.name, raw = at.value;
        var m = raw.match(HOLE_ALL);
        var val = m ? lookup(scope, m[1]) : raw.indexOf('{{') >= 0 ? interp(raw, scope) : raw;
        var lname = name.toLowerCase();
        if (lname.indexOf('on') === 0 && lname.length > 2) {
          var evt = lname.slice(2);
          if (evt === 'change' && (tag === 'input' || tag === 'textarea')) {
            var type = (n.getAttribute('type') || 'text').toLowerCase();
            evt = (type === 'checkbox' || type === 'radio') ? 'change' : 'input';
          }
          if (typeof val === 'function') el.__h[evt] = val;
          continue;
        }
        if (lname === 'ref') { if (typeof val === 'function') el.__ref = val; continue; }
        if (lname === 'checked' && m) { el.__p.checked = !!val; continue; }
        if (lname === 'value' && m && (tag === 'input' || tag === 'textarea' || tag === 'select')) { el.__p.value = val == null ? '' : String(val); continue; }
        if (lname === 'class') { el.setAttribute('class', val); continue; }
        if (lname === 'for') { el.setAttribute('for', val); continue; }
        if (val === false || val == null) continue;
        if (val === true) { el.setAttribute(name, ''); continue; }
        el.setAttribute(name, String(val));
      }
      build(n, scope, svg, el);
      out.appendChild(el);
    }
  }

  // ---- patch the live DOM to match the freshly built one ----
  function bindEvents(live, fresh) {
    var types = Object.assign({}, live.__h || {}, fresh.__h || {});
    live.__h = fresh.__h || {};
    live.__bound = live.__bound || {};
    Object.keys(types).forEach(function (t) {
      if (!live.__bound[t]) {
        live.__bound[t] = true;
        live.addEventListener(t, function (e) { var f = live.__h && live.__h[t]; if (f) f(e); });
      }
    });
    if (fresh.__ref) fresh.__ref(live);
  }
  function syncProps(live, fresh) {
    var p = fresh.__p || {};
    if ('checked' in p && live.checked !== p.checked) live.checked = p.checked;
    if ('value' in p && live.value !== p.value) live.value = p.value;
  }
  // Atributos listados em data-dc-keep (ex.: href reescrito por outro script) não são revertidos.
  function patchAttrs(live, fresh) {
    var i, a;
    var keep = (live.getAttribute('data-dc-keep') || '').split(/\s+/).filter(Boolean);
    if (keep.length) keep.push('data-dc-keep');
    for (i = live.attributes.length - 1; i >= 0; i--) {
      a = live.attributes[i];
      if (keep.indexOf(a.name) >= 0) continue;
      if (!fresh.hasAttribute(a.name)) live.removeAttribute(a.name);
    }
    for (i = 0; i < fresh.attributes.length; i++) {
      a = fresh.attributes[i];
      if (keep.indexOf(a.name) >= 0) continue;
      if (live.getAttribute(a.name) !== a.value) live.setAttribute(a.name, a.value);
    }
  }
  function same(a, b) {
    return a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.tagName === b.tagName && a.namespaceURI === b.namespaceURI));
  }
  function morph(liveParent, freshParent) {
    var live = liveParent.firstChild, fresh = freshParent.firstChild;
    while (fresh) {
      var nextFresh = fresh.nextSibling;
      if (!live) {
        liveParent.appendChild(fresh);
        adopt(fresh);
      } else if (!same(live, fresh)) {
        var nextLive = live.nextSibling;
        liveParent.replaceChild(fresh, live);
        adopt(fresh);
        live = nextLive;
        fresh = nextFresh;
        continue;
      } else if (live.nodeType === 3) {
        if (live.nodeValue !== fresh.nodeValue) live.nodeValue = fresh.nodeValue;
        live = live.nextSibling;
      } else {
        patchAttrs(live, fresh);
        bindEvents(live, fresh);
        morph(live, fresh);
        syncProps(live, fresh);
        live = live.nextSibling;
      }
      fresh = nextFresh;
    }
    while (live) { var nx = live.nextSibling; liveParent.removeChild(live); live = nx; }
  }
  function adopt(node) {
    if (node.nodeType !== 1) return;
    var h = node.__h || {};
    node.__h = {};
    bindEvents(node, { __h: h, __ref: node.__ref });
    syncProps(node, node);
    for (var c = node.firstChild; c; c = c.nextSibling) adopt(c);
  }

  function mount(root, tpl, Component, props) {
    var inst = new Component(props || {});
    var m = {
      render: function (prevState) {
        var vals = inst.renderVals ? inst.renderVals() : {};
        var frag = document.createElement('div');
        build(tpl, vals, false, frag);
        morph(root, frag);
        document.dispatchEvent(new CustomEvent('dc:render'));
        if (prevState !== undefined && inst.componentDidUpdate) inst.componentDidUpdate(inst.props, prevState);
      }
    };
    inst.__mount = m;
    m.render();
    if (inst.componentDidMount) inst.componentDidMount();
    return inst;
  }

  window.DCLogic = DCLogic;
  window.DCLite = {
    start: function (Component) {
      var tplEl = document.getElementById('dc-template');
      var root = document.getElementById('app');
      var holder = document.createElement('div');
      holder.innerHTML = tplEl.innerHTML;
      window.__dcInstance = mount(root, holder, Component, {});
      document.dispatchEvent(new CustomEvent('dc:ready'));
    }
  };
})();
