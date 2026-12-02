/* Lógica da tela gerada a partir do canvas (fontes-canvas/Main.dc.html). */
class Component extends DCLogic {
  constructor(props) {
    super(props);
    let ck = null; try { ck = localStorage.getItem('homie_cookies'); } catch (e) {}
    this.state = { persona: 'marina', shown: 0, typing: null, paused: false, cookie: !!ck };
    this.timer = null;
    this.chatEl = null;
    this.started = false;
    this.setChat = (el) => { this.chatEl = el; };
    this.STORIES = {};
    this.STORIES.marina = [
      { t: 'date', text: 'Ter · 6 dias após o início do tratamento' },
      { t: 'out', time: '14:20', text: 'Oi, pessoal. Comecei o tratamento que combinamos. Desde então estou enjoada quase todo dia e o intestino travou. É normal? Estou pensando em parar.' },
      { t: 'in', who: 'Assistente de IA · revisado pela equipe', time: '14:31', text: 'Oi, Marina! Que bom que você avisou antes de decidir sozinha. Enjoo e intestino preso são comuns nas primeiras semanas. Me conta: está conseguindo beber água e comer?' },
      { t: 'out', time: '14:33', text: 'Água sim. Mas comida pesada me derruba. Ontem vomitei uma vez depois do almoço.' },
      { t: 'in', who: 'Assistente de IA · revisado pela equipe', time: '14:36', text: 'Vamos ajustar estes dias:\n• refeições pequenas, a cada 3 horas\n• comer devagar e parar ao sentir saciedade\n• evitar fritura e comida gordurosa\n• bastante água e mais fibras: aveia, frutas com casca, legumes\nMandei um cardápio aqui na conversa.' },
      { t: 'in', who: 'Equipe de saúde', time: '14:52', text: 'Marina, revisamos seu prontuário em equipe. Por enquanto, siga como combinamos e não mude nada por conta própria. Vá ao pronto-socorro se tiver dor forte na barriga que não passa ou vai para as costas, vômitos que impedem beber líquidos, ou boca muito seca, pouco xixi e tontura.' },
      { t: 'in', who: 'Equipe de saúde', time: '14:53', text: 'Para revermos juntos, sugerimos uma conversa rápida por vídeo na sexta, às 9h. Pode ser?' },
      { t: 'out', time: '14:55', text: 'Pode sim. Obrigada, já me sinto mais segura.' },
      { t: 'event', text: 'Vídeo agendado · Sex, 9h · 20 min' }
    ];
    this.STORIES.rafael = [
      { t: 'date', text: 'Sáb · 10 dias após o início do tratamento' },
      { t: 'out', time: '10:05', text: 'Bom dia. Desde que comecei o tratamento quase não sinto fome. Ontem pulei o almoço e no futebol fiquei fraco, meio tonto. Isso é normal?' },
      { t: 'in', who: 'Assistente de IA · revisado pela equipe', time: '10:21', text: 'Bom dia, Rafael! Obrigado por avisar. Menos fome é esperado no começo, mas pular refeições e jogar em jejum pode causar fraqueza. A tontura passou? Você está bebendo água?' },
      { t: 'out', time: '10:24', text: 'Passou depois que comi. Água eu bebo pouco, uns 3 copos por dia.' },
      { t: 'in', who: 'Assistente de IA · revisado pela equipe', time: '10:30', text: 'Vamos ajustar:\n• não pule refeições, mesmo com pouca fome: porções menores, a cada 3 horas\n• proteína em todas: ovo, frango, iogurte\n• algo leve 1 hora antes do futebol\n• pelo menos 2 litros de água por dia\nMandei um cardápio aqui na conversa.' },
      { t: 'in', who: 'Equipe de saúde', time: '10:44', text: 'Rafael, revisamos seu prontuário em equipe. Por enquanto, siga como combinamos e não mude nada por conta própria. Procure um pronto-socorro se tiver desmaio, tontura que não passa, dor forte na barriga ou vômitos que impedem beber líquidos.' },
      { t: 'in', who: 'Equipe de saúde', time: '10:45', text: 'Também queremos ver as medidas de pressão que você anotou. Sugerimos uma conversa rápida por vídeo na segunda, às 19h30. Pode ser?' },
      { t: 'out', time: '10:47', text: 'Fechado. Valeu pela atenção.' },
      { t: 'event', text: 'Vídeo agendado · Seg, 19h30 · 20 min' }
    ];
    this.PERSONAS = {
      marina: { name: 'Marina', of: 'da Marina', title: 'Acompanhe a Marina, 41 anos.', bio: 'Gestora de projetos e mãe de dois, já perdeu e recuperou peso três vezes e não tem tempo para consultas presenciais. Quer preço claro e poder pedir reembolso ao plano.',
        j: ['Na pausa do almoço, Marina responde o questionário de saúde em 8 minutos e envia os exames recentes. Sem cartão.',
            'A equipe de saúde revisa histórico, exames e objetivos e confirma que pode ajudar. Só então Marina paga a avaliação e recebe os próximos passos.',
            'No caso da Marina, a equipe indica uma conversa ao vivo para fechar o plano. Ela escolhe o horário: 30 minutos, às 8h, antes do trabalho.',
            'Metas da semana, cardápio possível para a rotina dela, orientações do tratamento e o que esperar nas primeiras semanas.',
            'Surgem efeitos colaterais. Marina escreve para a equipe e recebe orientação por ali mesmo. A conversa está logo abaixo.',
            'Check-in mensal pelo WhatsApp, revisão do plano e uma conversa por vídeo por trimestre, ou antes, se a equipe ou a Marina precisarem.'] },
      rafael: { name: 'Rafael', of: 'do Rafael', title: 'Acompanhe o Rafael, 36 anos.', bio: 'Supervisor de logística, trabalha em turnos e joga futebol no fim de semana. O check-up da empresa mostrou peso e pressão subindo. Começou o tratamento com medo de errar.',
        j: ['Entre um turno e outro, Rafael responde o questionário de saúde em 8 minutos e envia os exames do check-up da empresa. Sem cartão.',
            'A equipe de saúde revisa histórico e exames. Como a pressão veio alta, pede medidas em casa por uma semana. Confirmada a indicação, Rafael paga a avaliação e segue.',
            'A equipe indica uma conversa ao vivo para fechar o plano. Rafael escolhe o horário que cabe na escala: 30 minutos, às 19h30.',
            'Metas da semana, cardápio para quem come fora e trabalha em turnos, orientações do tratamento e o que esperar nas primeiras semanas.',
            'Sem fome, Rafael pula refeições e fica fraco no futebol. Escreve para a equipe e recebe orientação em menos de 2 horas. A conversa está logo abaixo.',
            'Check-in mensal pelo WhatsApp, revisão do plano e da pressão, e uma conversa por vídeo por trimestre, ou antes, se a equipe ou o Rafael precisarem.'] }
    };
  }

  componentDidMount() {
    const reduce = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { this.setState({ shown: this.cur().length, paused: true }); return; }
    if (typeof IntersectionObserver !== 'undefined' && this.chatEl) {
      this.io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting) && !this.started) { this.started = true; this.later(() => this.step(), 600); }
      }, { threshold: 0.35 });
      this.io.observe(this.chatEl);
    } else {
      this.started = true;
      this.later(() => this.step(), 600);
    }
  }

  componentWillUnmount() {
    clearTimeout(this.timer);
    if (this.io) this.io.disconnect();
  }

  componentDidUpdate(prevProps, prevState) {
    if (this.chatEl && (prevState.shown !== this.state.shown || prevState.typing !== this.state.typing)) {
      this.chatEl.scrollTop = this.chatEl.scrollHeight;
    }
  }

  cur() { return this.STORIES[this.state.persona] || this.STORIES.marina; }

  setPersona(p) {
    if (p === this.state.persona) return;
    clearTimeout(this.timer);
    this.started = true;
    this.setState({ persona: p, shown: 0, typing: null, paused: false }, () => this.later(() => this.step(), 500));
  }

  later(fn, ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(fn, ms);
  }

  step() {
    if (this.state.paused) return;
    const msgs = this.cur();
    const i = this.state.shown;
    if (i >= msgs.length) {
      this.later(() => { this.setState({ shown: 0, typing: null }); this.later(() => this.step(), 900); }, 8000);
      return;
    }
    const m = msgs[i];
    if (m.t === 'date' || m.t === 'event') {
      this.later(() => { this.setState({ shown: i + 1 }); this.later(() => this.step(), 900); }, 700);
      return;
    }
    const typingMs = Math.min(2800, Math.max(1000, m.text.length * 18));
    this.setState({ typing: m.t });
    this.later(() => {
      this.setState({ shown: i + 1, typing: null });
      const readMs = Math.min(2600, Math.max(900, m.text.length * 12));
      this.later(() => this.step(), readMs);
    }, typingMs);
  }

  renderVals() {
    const s = this.state;
    const msgs = this.cur();
    const P = this.PERSONAS[s.persona] || this.PERSONAS.marina;
    let statusLine = 'Equipe de saúde e assistente de IA';
    if (s.typing === 'in') statusLine = (msgs[s.shown] && /IA/.test(msgs[s.shown].who) ? 'Assistente de IA' : 'Equipe de saúde') + ' digitando…';
    else if (s.typing === 'out') statusLine = P.name + ' está digitando…';
    const pb = (on) => 'font-family: Jost, sans-serif; font-size: 15px; min-height: 44px; padding: 0 16px; border-radius: 999px; cursor: pointer; ' + (on ? 'background: #003153; color: #FFFFFF; border: 2px solid #003153;' : 'background: #FAF8F2; color: #17222E; border: 1px solid #C9C1AC;');
    return {
      isMarina: s.persona === 'marina', isRafael: s.persona === 'rafael',
      pTitle: P.title, pBio: P.bio, pOf: P.of,
      j1: P.j[0], j2: P.j[1], j3: P.j[2], j4: P.j[3], j5: P.j[4], j6: P.j[5],
      marinaPressed: s.persona === 'marina' ? 'true' : 'false', rafaelPressed: s.persona === 'rafael' ? 'true' : 'false',
      marinaBtn: pb(s.persona === 'marina'), rafaelBtn: pb(s.persona === 'rafael'),
      pickMarina: () => this.setPersona('marina'), pickRafael: () => this.setPersona('rafael'),
      setChat: this.setChat,
      msgs: msgs.slice(0, s.shown).map((m) => ({
        text: m.text, time: m.time || '', who: m.who || '',
        isDate: m.t === 'date', isOut: m.t === 'out', isIn: m.t === 'in', isEvent: m.t === 'event'
      })),
      typingIn: s.typing === 'in',
      typingOut: s.typing === 'out',
      typingWho: s.typing === 'in' && msgs[s.shown] ? msgs[s.shown].who : '',
      statusLine: statusLine,
      paused: s.paused,
      playing: !s.paused,
      pauseLabel: s.paused ? 'Continuar a conversa' : 'Pausar a conversa',
      togglePause: () => {
        if (s.paused) { this.setState({ paused: false }, () => this.step()); }
        else { clearTimeout(this.timer); this.setState({ paused: true, typing: null }); }
      },
      replay: () => {
        clearTimeout(this.timer);
        this.started = true;
        this.setState({ shown: 0, typing: null, paused: false }, () => this.later(() => this.step(), 500));
      },
      showCookie: !s.cookie,
      acceptCookies: () => { try { localStorage.setItem('homie_cookies', 'all'); } catch (e) {} this.setState({ cookie: true }); },
      essentialCookies: () => { try { localStorage.setItem('homie_cookies', 'essential'); } catch (e) {} this.setState({ cookie: true }); }
    };
  }
}

DCLite.start(Component);
