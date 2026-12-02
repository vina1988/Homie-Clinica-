/* Lógica da tela gerada a partir do canvas (fontes-canvas/Avaliacao4.dc.html). */
class Component extends DCLogic {
  constructor(props) { super(props); this.state = { c1: false, c2: false, c3: true, c4: false }; }
  renderVals() {
    const s = this.state;
    const t = (k) => () => this.setState({ [k]: !this.state[k] });
    const ready = s.c1 && s.c2 && s.c4;
    return { c1: s.c1, c2: s.c2, c3: s.c3, c4: s.c4, t1: t('c1'), t2: t('c2'), t3: t('c3'), t4: t('c4'), ready: ready, notReady: !ready };
  }
}

DCLite.start(Component);
