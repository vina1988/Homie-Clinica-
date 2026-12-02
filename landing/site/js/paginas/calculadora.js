/* Lógica da tela gerada a partir do canvas (fontes-canvas/Calculadora.dc.html). */
class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = { cf: { sex: '', dur: '', age: '', ht: '', w0: '', wn: '', w3: '' }, cres: { sex: 'F', dur: 10, age: 44, ht: 168, w0: 98, wn: 84, w3: NaN }, cex: true, cerr: '',
      lead: { name: '', sit: 'em_tratamento', mail: '', tel: '', c1: false, c2: false }, lerr: '', lsent: false };
  }

  runCalc() {
    const n = (v) => { const x = parseFloat(String(v).replace(',', '.')); return isFinite(x) ? x : NaN; };
    const f = this.state.cf;
    const d = { sex: f.sex, dur: n(f.dur), age: n(f.age), ht: n(f.ht), w0: n(f.w0), wn: n(f.wn), w3: n(f.w3) };
    const m = [];
    if (!(d.dur >= 1 && d.dur <= 120)) m.push('meses de tratamento (1 a 120)');
    if (!(d.age >= 18 && d.age <= 100)) m.push('idade (18 a 100)');
    if (!(d.ht >= 120 && d.ht <= 230)) m.push('altura em cm (120 a 230)');
    if (!d.sex) m.push('sexo');
    if (!(d.w0 >= 35 && d.w0 <= 350)) m.push('peso antes de começar');
    if (!(d.wn >= 30 && d.wn <= 350)) m.push('peso de hoje');
    let err = m.length ? 'Confira: ' + m.join(', ') + '.' : '';
    if (!err && d.wn >= d.w0) err = 'O peso de hoje precisa ser menor que o peso inicial para estimar o reganho.';
    if (!err && (d.w0 - d.wn) / d.w0 > 0.6) err = 'A perda informada passa de 60%. Confira os pesos.';
    if (!err && isFinite(d.w3) && (d.w3 > d.w0 * 1.05 || d.w3 < d.wn * 0.9)) err = 'O peso aos 3 meses parece fora do esperado. Confira ou deixe em branco.';
    if (err) { this.setState({ cerr: err }); return; }
    this.setState({ cerr: '', cres: d, cex: false });
  }

  calcView() {
    const d = this.state.cres;
    if (!d) return { hasResult: false, noResult: true };
    const F = 0.575, LO = 0.66, HI = 1.4, TAU = 6, K = 1 - Math.exp(-12 / TAU);
    const g = (t) => (1 - Math.exp(-t / TAU)) / K;
    const lost = d.w0 - d.wn, pct = lost / d.w0 * 100, h = d.ht / 100;
    const at = (t, f) => d.wn + lost * Math.min(1, f * g(t));
    const half = (f) => (f < 0.5 ? null : -TAU * Math.log(1 - 0.5 / f * K));
    const fmt = (v, k) => v.toLocaleString('pt-BR', { minimumFractionDigits: k == null ? 1 : k, maximumFractionDigits: k == null ? 1 : k });
    const fHi = Math.min(1, F * HI), fLo = F * LO;
    const w12 = at(12, F), w12hi = at(12, fHi), w12lo = at(12, fLo);
    const yMax = Math.ceil((Math.max(d.w0, w12hi) + 1) / 2) * 2, yMin = Math.floor((d.wn - 2) / 2) * 2;
    const X = (t) => 48 + t * 41, Y = (v) => 16 + (yMax - v) / (yMax - yMin) * 274;
    const ts = []; for (let i = 0; i <= 48; i++) ts.push(i / 4);
    const pathOf = (f) => ts.map((t, i) => (i ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(at(t, f)).toFixed(1)).join(' ');
    const hiPts = ts.map((t) => X(t).toFixed(1) + ' ' + Y(at(t, fHi)).toFixed(1));
    const loPts = ts.map((t) => X(t).toFixed(1) + ' ' + Y(at(t, fLo)).toFixed(1)).reverse();
    const range = yMax - yMin;
    let step = range > 40 ? 10 : range > 20 ? 5 : range > 8 ? 2 : 1;
    let ticks = [];
    for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) ticks.push(v);
    if (ticks.length > 6) { step *= 2; ticks = []; for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) ticks.push(v); }
    const tk = {};
    for (let i = 0; i < 6; i++) { const v = ticks[i]; tk['t' + i] = v == null ? '' : String(v); tk['t' + i + 'y'] = v == null ? -50 : (Y(v) + 4).toFixed(1); }
    const halfW = d.wn + lost / 2;
    const resp = pct < 5 ? ['Resposta baixa', '#FDECEC', '#A1262C'] : pct < 10 ? ['Resposta parcial', '#FFF4DC', '#8A5A00'] : ['Boa resposta', '#E3F6EE', '#0B7A5E'];
    const flags = [];
    if (d.dur < 3) flags.push('tratamento com menos de 3 meses');
    if (pct > 30) flags.push('perda acima de 30%');
    if (d.w0 / (h * h) < 27) flags.push('IMC inicial abaixo de 27');
    let pace = '';
    if (isFinite(d.w3) && d.dur >= 4) { const p3 = (d.w0 - d.w3) / d.w0 * 100; const share = Math.min(100, p3 / pct * 100); pace = 'Ritmo inicial: ' + fmt(p3) + '% perdidos nos 3 primeiros meses, ' + Math.round(share) + '% de toda a sua perda. Este dado ainda não altera o cálculo e servirá para a versão com modelo próprio.'; }
    const tH = half(F), tHH = half(fHi);
    const reg = w12 - d.wn;
    let yNowL = Y(d.wn) + 4, y12L = Y(w12) + 4;
    if (Math.abs(yNowL - y12L) < 14) y12L = yNowL - 14;
    return Object.assign({
      hasResult: true, noResult: false,
      gridPath: ticks.map((v) => 'M48 ' + Y(v).toFixed(1) + ' H540').join(' '),
      yInit: Y(d.w0).toFixed(1), yInitL: (Y(d.w0) + 4).toFixed(1),
      yHalf: Y(halfW).toFixed(1), yHalfL: (Y(halfW) + 4).toFixed(1),
      yNow: Y(d.wn).toFixed(1), yNowL: yNowL.toFixed(1), y12L: y12L.toFixed(1),
      bandPath: 'M' + hiPts.concat(loPts).join(' L') + ' Z',
      stopPath: pathOf(F),
      wNowTxt: fmt(d.wn) + ' kg', w12Txt: fmt(w12) + ' kg',
      chartLabel: 'Gráfico: peso atual de ' + fmt(d.wn) + ' kg. Se interromper hoje, cerca de ' + fmt(w12) + ' kg em 12 meses.',
      pctTxt: fmt(pct) + '%',
      lostTxt: fmt(lost) + ' kg em ' + d.dur + (d.dur === 1 ? ' mês' : ' meses'),
      respTxt: resp[0],
      respStyle: 'display: inline-block; margin-top: 8px; font-size: 12px; font-weight: 500; padding: 2px 10px; border-radius: 999px; background: ' + resp[1] + '; color: ' + resp[2] + ';',
      regTxt: '+' + fmt(reg) + ' kg',
      regRangeTxt: 'faixa de +' + fmt(w12lo - d.wn) + ' a +' + fmt(w12hi - d.wn) + ' kg · peso ≈ ' + fmt(w12) + ' kg',
      halfTxt: tH == null ? 'mais de 12 meses' : '≈ ' + Math.max(1, Math.round(tH)) + (Math.round(tH) === 1 ? ' mês' : ' meses'),
      halfSub: 'no cenário central' + (tHH != null ? ' · ≈ ' + Math.max(1, Math.round(tHH)) + ' meses no pior cenário' : ''),
      resultMsg: pct < 5
        ? 'Sua perda até agora é pequena. Antes de pensar em manutenção, vale rever o tratamento com a equipe de saúde.'
        : 'Se o tratamento for interrompido, os estudos indicam que, em média, cerca de 58% do peso perdido volta em 1 ano. Manter o resultado costuma exigir acompanhamento contínuo, com decisões clínicas planejadas sobre o tratamento, alimentação, saúde mental e rotina.',
      paceTxt: pace,
      flagTxt: flags.length ? 'Seu perfil está fora da faixa dos estudos (' + flags.join(', ') + '). Considere a projeção apenas uma aproximação.' : ''
    }, tk);
  }

  sendLead() {
    const l = this.state.lead;
    const tel = String(l.tel).replace(/\D/g, '');
    const okMail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(l.mail).trim());
    if (!okMail && !(tel.length >= 10 && tel.length <= 11)) { this.setState({ lerr: 'Informe um e-mail válido ou um WhatsApp com DDD.' }); return; }
    if (!l.c1) { this.setState({ lerr: 'Para enviar o resumo, marque a autorização de uso dos dados.' }); return; }
    if (this.state.lsending) return;
    if (typeof window === 'undefined' || !window.HomieIntake) { this.setState({ lerr: 'Não conseguimos enviar agora. Tente de novo em instantes ou fale com a equipe pelo WhatsApp.' }); return; }
    this.setState({ lerr: 'Enviando seu resumo…', lsending: true });
    window.HomieIntake.enviarLead({ nome: l.name, email: l.mail, whatsapp: tel, situacao: l.sit,
      consentimentos: { resumo: !!l.c1, conteudo: !!l.c2 }, entradas: this.state.cres })
      .then(() => this.setState({ lerr: '', lsent: true, lsending: false }))
      .catch(() => this.setState({ lsending: false, lerr: 'Não conseguimos enviar agora. Tente de novo em instantes ou fale com a equipe pelo WhatsApp.' }));
  }

  renderVals() {
    const s = this.state;
    const cf = s.cf, l = s.lead;
    const setF = (k) => (e) => { const v = e && e.target ? e.target.value : e; this.setState({ cf: Object.assign({}, this.state.cf, { [k]: v }) }); };
    const setL = (k, chk) => (e) => { const v = e && e.target ? (chk ? e.target.checked : e.target.value) : e; this.setState({ lead: Object.assign({}, this.state.lead, { [k]: v }) }); };
    const seg = (sel) => 'flex: 1 1 0; min-width: 0; font-family: Jost, sans-serif; font-size: 15px; min-height: 44px; padding: 0 8px; border-radius: 12px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; ' + (sel ? 'background: #003153; color: #FFFFFF; border: 2px solid #003153;' : 'background: #FFFFFF; color: #17222E; border: 1px solid #C9C1AC;');
    return Object.assign({
      fDur: cf.dur, fAge: cf.age, fHt: cf.ht, fW0: cf.w0, fWn: cf.wn, fW3: cf.w3,
      onDur: setF('dur'), onAge: setF('age'), onHt: setF('ht'), onW0: setF('w0'), onWn: setF('wn'), onW3: setF('w3'),
      sexOpts: [['F', 'Feminino'], ['M', 'Masculino']].map((o) => ({ label: o[1], pressed: cf.sex === o[0] ? 'true' : 'false', style: seg(cf.sex === o[0]), pick: () => setF('sex')(o[0]) })),
      calcErr: s.cerr,
      isExample: !!s.cex,
      calc: () => this.runCalc(),
      fillExample: () => this.setState({ cf: { sex: 'F', dur: '10', age: '44', ht: '168', w0: '98', wn: '84', w3: '91' }, cerr: '' }),
      lName: l.name, lSit: l.sit, lMail: l.mail, lTel: l.tel, lC1: l.c1, lC2: l.c2,
      onLName: setL('name'), onLSit: setL('sit'), onLMail: setL('mail'), onLTel: setL('tel'), onLC1: setL('c1', true), onLC2: setL('c2', true),
      lErr: s.lerr, leadOpen: !s.lsent, leadSent: s.lsent,
      sendLead: () => this.sendLead()
    }, this.calcView());
  }
}

DCLite.start(Component);
