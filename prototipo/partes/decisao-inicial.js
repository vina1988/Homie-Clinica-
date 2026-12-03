async function abrir(t) {
  tarefaSel = t.id;
  const isPac = t.paciente_id;
  const pj = await api({ acao: "paciente", paciente_id: isPac }).catch(() => null);
  const av = pj?.avaliacao || null;
  const sug = t.sugestao_para_medico || av?.sugestao_para_medico;
  const flags = t.flags || av?.flags || [];
  const avId = av?.id;
  $("#det").innerHTML = `<div style="display:flex;justify-content:space-between"><div><b style="font-size:15px">${esc(t.nome)}</b> <span class="muted">· ${esc(t.etapa)}</span></div><a class="btn sec sm" href="#/paciente/${t.paciente_id}" style="text-decoration:none">Abrir ficha</a></div>
    ${(() => { const [d, rel] = String(t.descricao || "").split("\nRelato do paciente: "); return `<div class="muted" style="white-space:pre-wrap">${esc(d)}</div>${rel ? `<div class="flag" style="border-left:3px solid #b54708;background:#fffaeb"><b>Relato livre do paciente</b> <span class="muted">(ler antes de decidir)</span><br>${esc(rel.replace(/^"|"$/g, ""))}</div>` : ""}`; })()}
    ${(t.imc ?? av?.imc) ? `<h3>Triagem automática <span class="muted" style="font-weight:400;font-size:12px">protocolo ${esc(av?.versao_protocolo || "v0.1")}</span></h3><div>IMC <b>${String(t.imc ?? av?.imc).replace(".", ",")}</b> · destino: <b>${esc(ROTA_NOME[t.rota ?? av?.rota] || (t.rota ?? av?.rota))}</b>${av ? ` · ${esc((av.cenarios || []).map((c) => CENARIO_NOME[c] || c).join(", "))}` : ""}</div>` : ""}
    ${escoresLegiveis(av?.escores, pj?.paciente?.idade ?? av?.idade ?? null)}
    ${flags.map(flagLegivel).join("")}
    ${sug ? `<h3>Sugestão de apoio (não é decisão)</h3><div>1ª escolha: <b>${esc(sug.farmacos_primeira_escolha.join(" ou "))}</b> · alternativas: ${esc(sug.alternativas.join(", "))}</div><div class="muted">${esc(sug.racional)}</div><div class="muted">Exames: ${esc(sug.exames_sugeridos.join(", "))}</div><div class="muted"><i>${esc(sug.aviso)}</i></div>` : ""}
    ${(av?.plano_multidisciplinar || []).length ? `<h3>Plano multidisciplinar proposto <span class="muted" style="font-weight:400;font-size:12px" title="OMS 2025: estilo de vida como padrão mínimo">OMS 2025</span></h3>${av.plano_multidisciplinar.map((p) => `<div class="flag"><b>${esc(p.dominio)}</b>: ${esc(p.acao)}</div>`).join("")}` : ""}
    ${avId && !av.revisada_em && ["revisao_assincrona","teleconsulta","urgencia"].includes(t.tipo) ? `
      <h3>Decisão médica</h3>
      <div class="row2"><div><label>Decisão</label><select id="dec"><option value="iniciar_tratamento">Iniciar tratamento</option><option value="consulta_sincrona">Pedir consulta por vídeo</option><option value="nao_elegivel">Não elegível</option><option value="bloqueado">Contraindicado</option><option value="encaminhar">Encaminhar</option></select></div>
      <div><label>Concordância com o motor</label><select id="conc"><option value="concorda">Concordo</option><option value="parcial">Em parte</option><option value="discorda">Discordo</option></select></div></div>
      <div class="row2"><div><label>Fármaco (se iniciar)</label><select id="farm"><option value="tirzepatida">Tirzepatida 2,5 mg/sem</option><option value="semaglutida_2_4">Semaglutida 0,25 mg/sem</option><option value="liraglutida_3">Liraglutida 0,6 mg/dia</option><option value="">Sem receita agora</option></select></div><div><label>CID-10</label><input id="cid" value="E66.0"></div></div>
      <label>Justificativa (obrigatória se discordar)</label><input id="just">
      <label>Conduta e orientações</label><textarea id="cond" rows="2">Iniciar no primeiro degrau da bula; orientações de aplicação; plano nutricional e de atividade física; retorno em 4 semanas.</textarea>
      <button class="btn" id="bDec">Assinar e enviar ao paciente</button><div id="decRes" class="erro"></div>` : av?.revisada_em ? `<p class="muted">Avaliação revisada em ${new Date(av.revisada_em).toLocaleString("pt-BR")}.</p>` : ""}
    ${["escalonamento_conversa","urgencia","evento_adverso"].includes(t.tipo) ? `<button class="btn sec" id="bDev">Atendimento concluído: devolver a conversa ao assistente</button>` : ""}`;
  if ($("#bDec")) $("#bDec").onclick = async () => {
    const farm = $("#farm").value;
    const esquemas = { tirzepatida: { degraus_mg: [2.5, 5, 7.5, 10, 12.5, 15], semanas_por_degrau: 4, inicio_mg: 2.5 }, semaglutida_2_4: { degraus_mg: [0.25, 0.5, 1, 1.7, 2.4], semanas_por_degrau: 4, inicio_mg: 0.25 }, liraglutida_3: { degraus_mg: [0.6, 1.2, 1.8, 2.4, 3], semanas_por_degrau: 1, inicio_mg: 0.6 } };
    try {
      const r = await api({ acao: "decidir", avaliacao_id: avId, tarefa_id: t.id, decisao: $("#dec").value, concordancia: $("#conc").value, justificativa: $("#just").value || null,
        atendimento: { conduta: $("#cond").value, cid10: $("#cid").value ? [$("#cid").value] : null },
        receita: $("#dec").value === "iniciar_tratamento" && farm ? { farmaco: farm, esquema: esquemas[farm] } : undefined });
      $("#decRes").style.color = "#067647"; $("#decRes").textContent = "Assinado. Atendimento no prontuário, auditoria gravada e paciente avisado.";
    } catch (e) { $("#decRes").textContent = e.message; }
    await carregarConversa(); await carregarFila(); await carregarFicha();
  };
  if ($("#bDev")) $("#bDev").onclick = async () => { await api({ acao: "devolver", paciente_id: t.paciente_id }); await carregarFila(); await carregarConversa(); $("#det").innerHTML = '<p class="muted">Conversa devolvida ao assistente.</p>'; };
}


