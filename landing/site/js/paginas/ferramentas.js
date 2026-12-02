/* Lógica da tela gerada a partir do canvas (fontes-canvas/Ferramentas.dc.html). */
class Component extends DCLogic {
  constructor(props) {
    super(props);
    let tool = 'imc';
    try { const h = String(location.hash || '').replace('#', ''); if (Component.TOOLS[h]) tool = h; } catch (e) {}
    this.state = {
      tool: tool,
      f: {
        imc: { sex: '', ht: '', w: '', cw: '' },
        gasto: { sex: '', age: '', ht: '', w: '', act: '1.2' },
        prot: { ht: '', w: '', goal: 'perder' },
        passos: { w: '', now: '', goal: '' },
        hba1c: { a: '', g: '' },
        caneta: { c: [false, false, false, false, false, false, false, false] }
      },
      res: {}, err: '',
      lead: { name: '', mail: '', tel: '', c1: false, c2: false }, lerr: '', lsent: false, lsending: false
    };
  }

  static get TOOLS() {
    return {
      imc: { title: 'IMC e cintura', sub: 'Peso, altura e risco pela cintura', lead: 'imc', obj: 'inicio_tratamento' },
      gasto: { title: 'Gasto calórico', sub: 'Quanto o seu corpo usa por dia', lead: 'gasto', obj: 'inicio_tratamento' },
      prot: { title: 'Proteína diária', sub: 'Para preservar a massa muscular', lead: 'proteina', obj: 'manutencao' },
      passos: { title: 'Passos e calorias', sub: 'O que a caminhada representa', lead: 'passos', obj: 'sem_tempo' },
      hba1c: { title: 'Glicada e glicemia', sub: 'Converta o resultado do exame', lead: 'hba1c', obj: 'exames' },
      caneta: { title: 'Caneta segura', sub: 'Confira a procedência da compra', lead: 'caneta', obj: 'inicio_tratamento' }
    };
  }

  static get CAN() {
    return [
      ['Tenho receita de um médico que me avaliou.', 'Use o medicamento só com receita de um médico que avaliou você. A indicação e a dose dependem da sua saúde.'],
      ['Comprei em farmácia ou drogaria identificada, com nota fiscal.', 'Prefira farmácias com CNPJ, endereço e nota fiscal. Sem isso, não há como rastrear o produto.'],
      ['A farmácia reteve a receita.', 'Esses medicamentos exigem retenção da receita na farmácia. Venda sem receita é um sinal de alerta.'],
      ['O medicamento aparece com registro na consulta da Anvisa.', 'Confira o nome e o número de registro no site de consultas da Anvisa antes de usar.'],
      ['A caixa veio lacrada, com lote, validade e bula em português.', 'Embalagem violada, sem lote ou sem bula em português indica risco de falsificação.'],
      ['O produto chegou refrigerado e ficou na geladeira.', 'Canetas fora da refrigeração indicada podem perder o efeito. Confira as instruções da bula.'],
      ['O preço não estava muito abaixo do praticado nas farmácias.', 'Preço muito abaixo do normal é um dos sinais mais comuns de produto falsificado.'],
      ['Não comprei por rede social, aplicativo de mensagem ou site sem identificação.', 'Vendas por redes sociais e sites sem CNPJ concentram os casos de falsificação.']
    ];
  }

  n(v) { const x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(x) ? x : NaN; }
  fmt(v, k) { const d = k == null ? 1 : k; return v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  r50(v) { return Math.round(v / 50) * 50; }

  run() {
    const t = this.state.tool, f = this.state.f[t], n = (v) => this.n(v);
    const m = [];
    let r = null;
    if (t === 'imc') {
      const ht = n(f.ht), w = n(f.w), cw = n(f.cw);
      if (!f.sex) m.push('sexo');
      if (!(ht >= 120 && ht <= 230)) m.push('altura em cm (120 a 230)');
      if (!(w >= 30 && w <= 350)) m.push('peso em kg (30 a 350)');
      if (f.cw !== '' && !(cw >= 50 && cw <= 220)) m.push('cintura em cm (50 a 220) ou deixe em branco');
      if (!m.length) r = { sex: f.sex, ht: ht, w: w, cw: isFinite(cw) ? cw : null };
    } else if (t === 'gasto') {
      const age = n(f.age), ht = n(f.ht), w = n(f.w), act = n(f.act);
      if (!f.sex) m.push('sexo');
      if (!(age >= 18 && age <= 100)) m.push('idade (18 a 100)');
      if (!(ht >= 120 && ht <= 230)) m.push('altura em cm (120 a 230)');
      if (!(w >= 30 && w <= 350)) m.push('peso em kg (30 a 350)');
      if (!m.length) r = { sex: f.sex, age: age, ht: ht, w: w, act: act };
    } else if (t === 'prot') {
      const ht = n(f.ht), w = n(f.w);
      if (!(ht >= 120 && ht <= 230)) m.push('altura em cm (120 a 230)');
      if (!(w >= 30 && w <= 350)) m.push('peso em kg (30 a 350)');
      if (!m.length) r = { ht: ht, w: w, goal: f.goal };
    } else if (t === 'passos') {
      const w = n(f.w), now = n(f.now), goal = n(f.goal);
      if (!(w >= 30 && w <= 350)) m.push('peso em kg (30 a 350)');
      if (!(now >= 0 && now <= 60000)) m.push('passos de hoje (0 a 60.000)');
      if (!(goal >= 500 && goal <= 60000)) m.push('meta de passos (500 a 60.000)');
      if (!m.length) r = { w: w, now: now, goal: goal };
    } else if (t === 'hba1c') {
      const a = n(f.a), g = n(f.g);
      if (isFinite(a)) { if (!(a >= 4 && a <= 15)) m.push('hemoglobina glicada entre 4% e 15%'); else r = { a: a, g: 28.7 * a - 46.7 }; }
      else if (isFinite(g)) { if (!(g >= 60 && g <= 400)) m.push('glicemia média entre 60 e 400 mg/dL'); else r = { a: (g + 46.7) / 28.7, g: g }; }
      else m.push('um dos dois campos');
    } else if (t === 'caneta') {
      r = { c: f.c.slice() };
    }
    if (m.length) { this.setState({ err: 'Confira: ' + m.join(', ') + '.' }); return; }
    const res = Object.assign({}, this.state.res, { [t]: r });
    this.setState({ err: '', res: res });
  }

  imcCls(b) {
    if (b < 18.5) return ['Abaixo do peso', '#8A5A00'];
    if (b < 25) return ['Peso adequado', '#0B7A5E'];
    if (b < 30) return ['Sobrepeso', '#8A5A00'];
    if (b < 35) return ['Obesidade grau 1', '#A3360A'];
    if (b < 40) return ['Obesidade grau 2', '#A3360A'];
    return ['Obesidade grau 3', '#A1262C'];
  }

  view() {
    const t = this.state.tool, r = this.state.res[t], v = { hasResult: !!r, noResult: !r, summary: '', entradas: {} };
    ['imc', 'gasto', 'prot', 'passos', 'hba1c', 'caneta'].forEach((k) => { v['show_' + k] = !!r && k === t; });
    if (!r) return v;
    const fmt = (x, k) => this.fmt(x, k);
    if (t === 'imc') {
      const h = r.ht / 100, b = r.w / (h * h), c = this.imcCls(b);
      v.rImc = fmt(b); v.rImcCls = c[0]; v.rImcCol = c[1];
      let cwCls = 'informe a cintura para completar', cwCol = '#5A6470', rce = '—', rceCls = 'depende da cintura', rceCol = '#5A6470', cwHigh = false;
      if (r.cw) {
        const lim = r.sex === 'M' ? [94, 102] : [80, 88];
        if (r.cw >= lim[1]) { cwCls = 'Risco muito aumentado'; cwCol = '#A1262C'; cwHigh = true; }
        else if (r.cw >= lim[0]) { cwCls = 'Risco aumentado'; cwCol = '#A3360A'; cwHigh = true; }
        else { cwCls = 'Dentro da referência'; cwCol = '#0B7A5E'; }
        const q = r.cw / r.ht;
        rce = fmt(q, 2); rceCls = q >= 0.5 ? 'acima de 0,5: risco aumentado' : 'abaixo de 0,5'; rceCol = q >= 0.5 ? '#A3360A' : '#0B7A5E';
        if (q >= 0.5) cwHigh = true;
      }
      v.rCw = r.cw ? fmt(r.cw, 0) + ' cm' : '—'; v.rCwCls = cwCls; v.rCwCol = cwCol; v.rRce = rce; v.rRceCls = rceCls; v.rRceCol = rceCol;
      if (b < 18.5) v.rImcMsg = 'Seu IMC está abaixo do esperado. Vale conversar com um profissional de saúde para entender a causa, antes de qualquer mudança na alimentação.';
      else if (b >= 30 || (b >= 27 && cwHigh)) v.rImcMsg = 'Seu resultado indica que vale uma avaliação com equipe de saúde. Obesidade é uma doença crônica, tem tratamento e o acompanhamento faz diferença no resultado.';
      else if (b >= 25) v.rImcMsg = 'Faixa de sobrepeso. Hábitos e acompanhamento ajudam a evitar que o peso suba e a reduzir o risco cardiometabólico.' + (cwHigh ? ' A sua cintura merece atenção.' : '');
      else v.rImcMsg = cwHigh ? 'Seu IMC está na faixa adequada, mas a cintura indica gordura concentrada no abdome, que aumenta o risco cardiometabólico.' : 'Seu IMC está na faixa adequada.' + (r.cw ? ' A cintura também está dentro da referência.' : ' Informe a cintura para completar a leitura do risco.');
      v.summary = 'IMC ' + fmt(b) + ' (' + c[0] + ')' + (r.cw ? ' · cintura ' + fmt(r.cw, 0) + ' cm (' + cwCls.toLowerCase() + ')' : '');
      v.entradas = { sexo: r.sex, altura_cm: r.ht, peso_kg: r.w, cintura_cm: r.cw || 0, imc: Math.round(b * 10) / 10 };
    } else if (t === 'gasto') {
      const bmr = 10 * r.w + 6.25 * r.ht - 5 * r.age + (r.sex === 'M' ? 5 : -161), tdee = bmr * r.act, h = r.ht / 100, b = r.w / (h * h);
      const floor = r.sex === 'M' ? 1500 : 1200;
      v.rBmr = fmt(this.r50(bmr), 0) + ' kcal'; v.rTdee = fmt(this.r50(tdee), 0) + ' kcal';
      if (b < 18.5) { v.rDef = 'não indicada'; v.rDefSub = 'IMC abaixo de 18,5'; v.rGasMsg = 'Com IMC abaixo de 18,5, perder peso não é indicado. Converse com um profissional de saúde sobre a sua alimentação.'; }
      else {
        const lo = Math.max(floor, this.r50(tdee - 500)), hi = Math.max(floor, this.r50(tdee - 300));
        v.rDef = lo === hi ? fmt(lo, 0) + ' kcal' : fmt(lo, 0) + ' a ' + fmt(hi, 0) + ' kcal';
        v.rDefSub = lo === floor ? 'limitada ao mínimo seguro sem acompanhamento' : 'por dia, para perda gradual';
        v.rGasMsg = 'Uma redução de 300 a 500 kcal por dia costuma levar a perda gradual, de cerca de 0,25 a 0,5 kg por semana. Mais importante que o número exato é a qualidade da alimentação e a constância.';
      }
      v.rGasNote = 'Não siga dietas muito restritivas sem acompanhamento. Se você tem ou já teve dificuldade com a alimentação, busque orientação profissional antes de mudar a dieta.';
      v.summary = 'Gasto diário estimado ' + v.rTdee + ' · repouso ' + v.rBmr;
      v.entradas = { sexo: r.sex, idade: r.age, altura_cm: r.ht, peso_kg: r.w, fator_atividade: r.act };
    } else if (t === 'prot') {
      const h = r.ht / 100, b = r.w / (h * h), ideal = 25 * h * h, adj = b >= 30;
      const ref = adj ? ideal + 0.25 * (r.w - ideal) : r.w;
      const k = r.goal === 'manter' ? [0.8, 1.0] : r.goal === 'tratamento' ? [1.2, 1.5] : [1.0, 1.2];
      const lo = Math.round(ref * k[0] / 5) * 5, hi = Math.round(ref * k[1] / 5) * 5;
      v.rPDay = fmt(lo, 0) + ' a ' + fmt(hi, 0) + ' g'; v.rPSub = fmt(k[0]) + ' a ' + fmt(k[1]) + ' g por kg de referência';
      v.rPMeal = fmt(Math.round(lo / 4), 0) + ' a ' + fmt(Math.round(hi / 3), 0) + ' g';
      v.rPRef = fmt(ref, 0) + ' kg'; v.rPRefSub = adj ? 'peso ajustado, pois o IMC é 30 ou mais' : 'o seu peso atual';
      v.rPMsg = 'Para ter uma ideia: 100 g de frango ou peixe têm cerca de 25 a 30 g de proteína; 1 ovo, cerca de 6 g; 1 pote de iogurte natural, de 6 a 10 g; 1 concha de feijão, cerca de 5 g. Distribuir ao longo do dia ajuda mais do que concentrar numa refeição.';
      v.rPNote = 'Quem tem doença nos rins, diabetes com alteração renal ou está grávida deve definir a proteína com o médico ou nutricionista.';
      v.summary = 'Proteína: ' + v.rPDay + ' por dia (' + v.rPSub + ')';
      v.entradas = { altura_cm: r.ht, peso_kg: r.w, objetivo: r.goal };
    } else if (t === 'passos') {
      const k = r.w * 0.0005, kn = r.now * k, kg = r.goal * k, mn = r.now / 100, mg = r.goal / 100;
      v.rSNow = fmt(kn, 0) + ' kcal'; v.rSNowSub = fmt(r.now, 0) + ' passos · ' + fmt(r.now * 0.7 / 1000) + ' km · ' + fmt(mn, 0) + ' min';
      v.rSGoal = fmt(kg, 0) + ' kcal'; v.rSGoalSub = fmt(r.goal, 0) + ' passos · ' + fmt(r.goal * 0.7 / 1000) + ' km · ' + fmt(mg, 0) + ' min';
      const dw = (kg - kn) * 7, mw = (mg - mn) * 7;
      v.rSWeek = (dw >= 0 ? '+' : '') + fmt(dw, 0) + ' kcal'; v.rSWeekSub = (mw >= 0 ? '+' : '') + fmt(mw, 0) + ' minutos de caminhada';
      v.rSMsg = mg * 7 >= 150 ? 'Com a meta, você chega a cerca de ' + fmt(mg * 7, 0) + ' minutos de caminhada por semana, dentro da referência da OMS de 150 a 300 minutos de atividade moderada.' : 'A OMS recomenda de 150 a 300 minutos de atividade moderada por semana. A sua meta dá cerca de ' + fmt(mg * 7, 0) + ' minutos: aumentar aos poucos já traz benefício.';
      v.summary = 'Passos: ' + fmt(r.now, 0) + ' hoje e meta de ' + fmt(r.goal, 0) + ' (' + v.rSWeek + ' por semana)';
      v.entradas = { peso_kg: r.w, passos_hoje: r.now, passos_meta: r.goal };
    } else if (t === 'hba1c') {
      v.rHA = fmt(r.a) + '%'; v.rHG = fmt(r.g, 0) + ' mg/dL'; v.rHGSub = 'equivale a ' + fmt(r.g / 18) + ' mmol/L';
      if (r.a < 5.7) { v.rHCls = 'Normal'; v.rHClsSub = 'abaixo de 5,7%'; v.rHCol = '#0B7A5E'; v.rHMsg = 'O valor está na faixa normal. Peso, cintura e histórico familiar ajudam a decidir de quanto em quanto tempo repetir o exame.'; }
      else if (r.a < 6.5) { v.rHCls = 'Pré-diabetes'; v.rHClsSub = 'de 5,7% a 6,4%'; v.rHCol = '#8A5A00'; v.rHMsg = 'O valor está na faixa de pré-diabetes. É o momento em que mudanças de hábito e acompanhamento têm mais chance de evitar o diabetes.'; }
      else { v.rHCls = 'Compatível com diabetes'; v.rHClsSub = '6,5% ou mais'; v.rHCol = '#A1262C'; v.rHMsg = 'O valor está na faixa compatível com diabetes. O diagnóstico precisa ser confirmado e acompanhado por um médico: leve o resultado à sua consulta.'; }
      v.summary = 'Hemoglobina glicada ' + v.rHA + ' ≈ glicemia média de ' + v.rHG + ' (' + v.rHCls.toLowerCase() + ')';
      v.entradas = { hba1c: Math.round(r.a * 10) / 10, glicemia_media: Math.round(r.g) };
    } else if (t === 'caneta') {
      const C = Component.CAN, ok = r.c.filter(Boolean).length;
      v.rCOk = ok + ' de 8'; v.rCCol = ok === 8 ? '#0B7A5E' : ok >= 5 ? '#8A5A00' : '#A1262C';
      v.rCAlerts = C.filter((x, i) => !r.c[i]).map((x) => x[1]); v.rCHasAlerts = v.rCAlerts.length > 0;
      v.rCMsg = ok === 8 ? 'Todos os sinais conferem. Mesmo assim, guarde a nota fiscal e a receita, e fale com o seu médico se notar algo diferente no produto ou no efeito.' : 'Há pontos que pedem atenção. Na dúvida, não use o produto antes de conversar com um profissional de saúde.';
      v.summary = 'Checagem de compra segura: ' + ok + ' de 8 sinais conferem';
      v.entradas = { itens_ok: ok };
    }
    return v;
  }

  sendLead(v) {
    const l = this.state.lead, t = this.state.tool;
    if (!v.hasResult) { this.setState({ lerr: 'Use a ferramenta primeiro: o resultado é o que enviamos para você.' }); return; }
    const tel = String(l.tel).replace(/\D/g, '');
    const okMail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(l.mail).trim());
    if (!okMail && !(tel.length >= 10 && tel.length <= 11)) { this.setState({ lerr: 'Informe um e-mail válido ou um WhatsApp com DDD.' }); return; }
    if (!l.c1) { this.setState({ lerr: 'Para enviar o resultado, marque a autorização de uso dos dados.' }); return; }
    if (this.state.lsending) return;
    if (typeof window === 'undefined' || !window.HomieIntake || !window.HomieIntake.enviarLeadFerramenta) { this.setState({ lerr: 'Não conseguimos enviar agora. Tente de novo em instantes ou fale com a equipe pelo WhatsApp.' }); return; }
    this.setState({ lerr: 'Enviando seu resultado…', lsending: true });
    window.HomieIntake.enviarLeadFerramenta({ ferramenta: Component.TOOLS[t].lead, nome: l.name, email: l.mail, whatsapp: tel,
      consentimentos: { resumo: !!l.c1, conteudo: !!l.c2 }, entradas: v.entradas, resultado: v.summary })
      .then(() => this.setState({ lerr: '', lsent: true, lsending: false }))
      .catch(() => this.setState({ lsending: false, lerr: 'Não conseguimos enviar agora. Tente de novo em instantes ou fale com a equipe pelo WhatsApp.' }));
  }

  pick(k) {
    this.setState({ tool: k, err: '', lerr: this.state.lsent ? '' : this.state.lerr, lsent: false });
    try { history.replaceState(null, '', '#' + k); } catch (e) {}
  }

  renderVals() {
    const s = this.state, t = s.tool, T = Component.TOOLS, f = s.f, l = s.lead;
    const setF = (tool, k) => (e) => { const val = e && e.target ? e.target.value : e; const nf = Object.assign({}, this.state.f); nf[tool] = Object.assign({}, nf[tool], { [k]: val }); this.setState({ f: nf }); };
    const setL = (k, chk) => (e) => { const val = e && e.target ? (chk ? e.target.checked : e.target.value) : e; this.setState({ lead: Object.assign({}, this.state.lead, { [k]: val }) }); };
    const seg = (sel) => 'flex: 1 1 0; min-width: 0; font-family: Jost, sans-serif; font-size: 15px; min-height: 44px; padding: 0 8px; border-radius: 12px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; ' + (sel ? 'background: #003153; color: #FFFFFF; border: 2px solid #003153;' : 'background: #FFFFFF; color: #17222E; border: 1px solid #C9C1AC;');
    const sexOpts = (tool) => [['F', 'Feminino'], ['M', 'Masculino']].map((o) => ({ label: o[1], pressed: f[tool].sex === o[0] ? 'true' : 'false', style: seg(f[tool].sex === o[0]), pick: () => setF(tool, 'sex')(o[0]) }));
    const toolStyle = (sel) => 'display: flex; flex-direction: column; gap: 4px; text-align: left; font-family: Jost, sans-serif; padding: 14px 16px; border-radius: 16px; cursor: pointer; min-height: 76px; box-sizing: border-box; ' + (sel ? 'background: #003153; color: #FFFFFF; border: 2px solid #003153;' : 'background: #FFFFFF; color: #003153; border: 1px solid #E0D9C8;');
    const EX = {
      imc: { sex: 'F', ht: '165', w: '88', cw: '96' },
      gasto: { sex: 'F', age: '42', ht: '165', w: '88', act: '1.375' },
      prot: { ht: '165', w: '88', goal: 'tratamento' },
      passos: { w: '88', now: '4000', goal: '7000' },
      hba1c: { a: '6,1', g: '' },
      caneta: { c: [true, true, false, true, true, true, false, true] }
    };
    const v = this.view();
    const name = T[t].title;
    const out = {
      tools: Object.keys(T).map((k) => ({ title: T[k].title, sub: T[k].sub, pressed: k === t ? 'true' : 'false', style: toolStyle(k === t), pick: () => this.pick(k) })),
      toolTitle: name,
      is_imc: t === 'imc', is_gasto: t === 'gasto', is_prot: t === 'prot', is_passos: t === 'passos', is_hba1c: t === 'hba1c', is_caneta: t === 'caneta',
      btnLabel: t === 'caneta' ? 'Ver resultado' : 'Calcular',
      emptyMsg: t === 'caneta' ? 'Marque os itens que valem para a sua compra e toque em Ver resultado.' : 'Preencha os dados e toque em Calcular para ver o seu resultado.',
      err: s.err,
      calc: () => this.run(),
      fillExample: () => { const nf = Object.assign({}, this.state.f); nf[t] = JSON.parse(JSON.stringify(EX[t])); this.setState({ f: nf, err: '' }); },
      imcSex: sexOpts('imc'), iHt: f.imc.ht, iW: f.imc.w, iCw: f.imc.cw, onIHt: setF('imc', 'ht'), onIW: setF('imc', 'w'), onICw: setF('imc', 'cw'),
      gasSex: sexOpts('gasto'), gAge: f.gasto.age, gHt: f.gasto.ht, gW: f.gasto.w, gAct: f.gasto.act, onGAge: setF('gasto', 'age'), onGHt: setF('gasto', 'ht'), onGW: setF('gasto', 'w'), onGAct: setF('gasto', 'act'),
      pHt: f.prot.ht, pW: f.prot.w, pGoal: f.prot.goal, onPHt: setF('prot', 'ht'), onPW: setF('prot', 'w'), onPGoal: setF('prot', 'goal'),
      sW: f.passos.w, sNow: f.passos.now, sGoal: f.passos.goal, onSW: setF('passos', 'w'), onSNow: setF('passos', 'now'), onSGoal: setF('passos', 'goal'),
      hA: f.hba1c.a, hG: f.hba1c.g, onHA: setF('hba1c', 'a'), onHG: setF('hba1c', 'g'),
      canItems: Component.CAN.map((c, i) => ({ label: c[0], checked: !!f.caneta.c[i], toggle: (e) => { const nf = Object.assign({}, this.state.f); const arr = nf.caneta.c.slice(); arr[i] = !!(e && e.target ? e.target.checked : !arr[i]); nf.caneta = { c: arr }; this.setState({ f: nf }); } })),
      objetivo: T[t].obj,
      waRef: 'FERR-' + T[t].lead.toUpperCase(),
      leadTitle: t === 'caneta' ? 'Receba o guia de compra segura' : 'Receba o seu resultado de ' + name.toLowerCase(),
      leadText: t === 'caneta' ? 'Enviamos a sua checagem e um guia com o que conferir antes de usar qualquer caneta.' : 'Enviamos o resultado e orientações práticas da equipe da clínica sobre o tema.',
      lName: l.name, lMail: l.mail, lTel: l.tel, lC1: l.c1, lC2: l.c2,
      onLName: setL('name'), onLMail: setL('mail'), onLTel: setL('tel'), onLC1: setL('c1', true), onLC2: setL('c2', true),
      lErr: s.lerr, leadOpen: !s.lsent, leadSent: s.lsent,
      sendLead: () => this.sendLead(v)
    };
    return Object.assign(out, v);
  }
}

DCLite.start(Component);
