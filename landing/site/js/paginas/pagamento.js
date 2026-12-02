/* Lógica da tela gerada a partir do canvas (fontes-canvas/Pagamento.dc.html). */
class Component extends DCLogic {
  constructor(props) { super(props); this.state = { pay: 'pix', slot: 1 }; }
  renderVals() {
    const s = this.state;
    const st = (on) => 'font-family: Jost, sans-serif; font-size: 14px; min-height: 44px; padding: 0 12px; border-radius: 12px; cursor: pointer; ' + (on ? 'background: #003153; color: #FFFFFF; border: 2px solid #003153;' : 'background: #FFFFFF; color: #17222E; border: 1px solid #C9C1AC;');
    const slots = ['Seg · 8h', 'Seg · 19h30', 'Ter · 12h', 'Ter · 18h', 'Qua · 8h30', 'Sáb · 10h'];
    return {
      payOpts: [['pix', 'Pix'], ['card', 'Cartão']].map((o) => ({ label: o[1], pressed: s.pay === o[0] ? 'true' : 'false', style: st(s.pay === o[0]) + ' flex: 1 1 0;', pick: () => this.setState({ pay: o[0] }) })),
      slots: slots.map((l, i) => ({ label: l, pressed: s.slot === i ? 'true' : 'false', style: st(s.slot === i), pick: () => this.setState({ slot: i }) })),
      payLabel: 'Pagar R$ 199 com ' + (s.pay === 'pix' ? 'Pix' : 'cartão') + ' e confirmar ' + slots[s.slot]
    };
  }
}

DCLite.start(Component);
