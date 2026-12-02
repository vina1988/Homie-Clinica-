/* Lógica da tela gerada a partir do canvas (fontes-canvas/Avaliacao.dc.html). */
class Component extends DCLogic {
  constructor(props) {
    super(props);
    this.state = { picked: { peso: true }, consent: false };
  }
  renderVals() {
    const list = [
      { id: 'peso', label: 'Perder peso e manter' },
      { id: 'comer', label: 'Comer melhor' },
      { id: 'mente', label: 'Ansiedade e fome emocional' },
      { id: 'exames', label: 'Entender meus exames' }
    ];
    const p = this.state.picked;
    const anyPicked = list.some((g) => p[g.id]);
    const ready = anyPicked && this.state.consent;
    const base = 'display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 54px; padding: 0 18px; border-radius: 16px; font-family: Jost, sans-serif; font-size: 17px; text-align: left; cursor: pointer; ';
    return {
      goals: list.map((g) => ({
        label: g.label,
        pressed: p[g.id] ? 'true' : 'false',
        style: base + (p[g.id] ? 'background: #003153; color: #FFFFFF; border: 2px solid #003153;' : 'background: #FFFFFF; color: #17222E; border: 2px solid #D5CFBF;'),
        markStyle: p[g.id] ? 'color: #D4AF37; font-weight: 700;' : 'color: transparent;',
        toggle: () => this.setState({ picked: Object.assign({}, p, { [g.id]: !p[g.id] }) })
      })),
      consent: this.state.consent,
      toggleConsent: () => this.setState({ consent: !this.state.consent }),
      ready: ready,
      notReady: !ready
    };
  }
}

DCLite.start(Component);
