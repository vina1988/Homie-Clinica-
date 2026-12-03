// ---------- celular ----------
function bolha(m) {
  const d = document.createElement("div");
  const hora = new Date(m.created_at || Date.now()).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (m.direcao === "entrada") { d.className = "msg out"; d.innerHTML = `${fmt(m.conteudo)}<div class="hora">${hora} ✓✓</div>`; return d; }
  const p = m.payload || { type: "text", text: { body: m.conteudo } };
  d.className = "msg";
  if (p.type === "text") d.innerHTML = fmt(p.text?.body);
  else if (p.type === "image") d.innerHTML = `<img src="${esc((p.image?.link || "").replace(/^https?:\/\/[^/]+/, ""))}" alt="" style="max-width:100%;border-radius:8px;display:block;margin-bottom:6px">${fmt(p.image?.caption || "")}`;
  else if (p.type === "template") d.innerHTML = `<i>[template ${esc(p.template?.name)}]</i>`;
  else if (p.type === "interactive" && p.interactive.type === "button") {
    d.innerHTML = fmt(p.interactive.body.text) + `<div class="bts">${p.interactive.action.buttons.map((b) => `<button data-id="${esc(b.reply.id)}" data-t="${esc(b.reply.title)}">${esc(b.reply.title)}</button>`).join("")}</div>`;
  } else if (p.type === "interactive" && p.interactive.type === "list") {
    const rows = p.interactive.action.sections.flatMap((s) => s.rows);
    d.innerHTML = fmt(p.interactive.body.text) + `<details class="lista"><summary>☰ ${esc(p.interactive.action.button)}</summary>${rows.map((r) => `<button class="op" data-id="${esc(r.id)}" data-t="${esc(r.title)}">${esc(r.title)}${r.description ? `<small>${esc(r.description)}</small>` : ""}</button>`).join("")}</details>`;
  } else d.textContent = m.conteudo;
  if (m.autor === "profissional") d.style.borderLeft = "3px solid #0f6e5c";
  d.insertAdjacentHTML("beforeend", `<div class="hora">${m.autor === "profissional" ? "equipe · " : ""}${hora}</div>`);
  d.querySelectorAll("button[data-id]").forEach((b) => b.onclick = () => enviar({ id: b.dataset.id, titulo: b.dataset.t }));
  return d;
}
async function carregarConversa() {
  const j = await api({ acao: "conversa", wa_id: waId });
  const c = $("#chat"); c.innerHTML = "";
  (j.mensagens || []).forEach((m) => c.appendChild(bolha(m)));
  c.scrollTop = c.scrollHeight;
  $("#estado").textContent = j.conversa ? `${j.conversa.estado} · modo ${j.conversa.modo}` : "sem conversa";
  return j;
}
async function enviar(msg) {
  try { await api({ acao: "mensagem", wa_id: waId, nome: $("#nome").value, ...msg }); }
  catch (e) { $("#chat").insertAdjacentHTML("beforeend", `<div class="msg sys">${esc(e.message)}</div>`); }
  await carregarConversa(); await carregarFila(); await carregarFicha();
}
$("#fMsg").onsubmit = (e) => { e.preventDefault(); const t = $("#txt").value.trim(); if (!t) return; $("#txt").value = ""; enviar({ texto: t }); };
$("#bMenu").onclick = () => enviar({ texto: "menu" });
$("#bCheck").onclick = async () => { await api({ acao: "checkin", wa_id: waId }).catch((e) => alertar(e)); carregarConversa(); };
$("#bReset").onclick = async () => {
  await api({ acao: "reset", wa_id: waId }).catch(() => {});
  waId = "55000" + String(Math.floor(1e8 + Math.random() * 9e8)); try { localStorage.setItem("homie_proto_wa", waId); } catch {}
  $("#tel").value = waId; $("#chat").innerHTML = ""; $("#ficha").textContent = "Paciente reiniciado."; carregarFila();
};
function alertar(e) { $("#chat").insertAdjacentHTML("beforeend", `<div class="msg sys">${esc(e.message || e)}</div>`); }

// Responde automaticamente as perguntas restantes como um paciente sem alterações
$("#bAuto").onclick = async () => {
  const btn = $("#bAuto"); btn.disabled = true;
  for (let i = 0; i < 70; i++) {
    const j = await api({ acao: "conversa", wa_id: waId });
    if (j.conversa?.estado !== "questionario") break;
    const ult = [...j.mensagens].reverse().find((m) => m.direcao === "saida");
    const p = ult?.payload || {}; const txt = (p.text?.body || p.interactive?.body?.text || "").toLowerCase();
    let msg;
    if (p.type === "interactive" && p.interactive.type === "button") {
      const bs = p.interactive.action.buttons; const b = bs.find((x) => /:n$|:0$/.test(x.reply.id)) || bs[0]; msg = { id: b.reply.id, titulo: b.reply.title };
    } else if (p.type === "interactive" && p.interactive.type === "list") {
      const r = p.interactive.action.sections[0].rows[0]; msg = { id: r.id, titulo: r.title };
    } else if (/circunfer/.test(txt)) msg = { texto: "não sei" };
    else if (/maior peso/.test(txt)) msg = { texto: String(Number($("#peso").value) + 6) };
    else if (/bari[aá]trica/.test(txt)) msg = { texto: "0" };
    else if (/minutos por semana/.test(txt)) msg = { texto: "60" };
    else if (/muscula|for[cç]a/.test(txt)) msg = { texto: "0" };
    else if (/motiva/.test(txt)) msg = { texto: "Quero cuidar da minha saúde e ter mais disposição" };
    else if (/condi[cç][oõ]es/.test(txt)) msg = { texto: "0" };
    else msg = { texto: "0" };
    await api({ acao: "mensagem", wa_id: waId, ...msg }).catch(alertar);
  }
  btn.disabled = false; await carregarConversa(); await carregarFila(); await carregarFicha();
};

// ---------- site ----------
$("#fSite").onsubmit = async (e) => {
  e.preventDefault();
  waId = $("#tel").value.replace(/\D/g, ""); try { localStorage.setItem("homie_proto_wa", waId); } catch {}
  const respostas = { idade: Number($("#idade").value), sexo: $("#sexo").value, peso: $("#peso").value, altura: $("#altura").value,
    comorbidades: [...document.querySelectorAll("#comorb input:checked")].map((x) => x.value) };
  if ($("#pancreatite").checked) respostas.pancreatite = true;
  if ($("#gravida").checked) respostas.gravida = true;
  if ($("#pref").checked) respostas.preferencia_medicamento = "Mounjaro";
  try {
    const j = await api({ acao: "site", canal: "bolt", telefone: waId, nome: $("#nome").value, respostas });
    $("#siteRes").innerHTML = `Paciente criado. Itens que o WhatsApp vai completar: <b>${j.itens_faltantes.length}</b>.${respostas.preferencia_medicamento ? "<br>Preferência de remédio do site: isolada (não chega ao motor nem ao médico) e registrada na auditoria." : ""}`;
  } catch (er) { $("#siteRes").innerHTML = `<span class="erro">${esc(er.message)}</span>`; }
  await carregarConversa(); await carregarFila(); await carregarFicha();
};

// ---------- ficha ----------
async function carregarFicha() {
  const j = await api({ acao: "paciente", wa_id: waId }).catch(() => null);
  if (!j?.paciente) return;
  const p = j.paciente, pesos = (j.medidas || []).filter((m) => m.tipo === "peso");
  $("#ficha").innerHTML = `<table>
    <tr><td>Etapa</td><td><b>${esc(p.etapa)}</b></td></tr>
    <tr><td>Consentimentos</td><td>${(j.consentimentos || []).map((c) => esc(c.tipo) + (c.aceito ? " ✓" : " ✗")).join(", ") || "—"}</td></tr>
    <tr><td>Pesos</td><td>${pesos.map((m) => m.valor).join(" → ") || "—"}</td></tr>
    <tr><td>Planos</td><td>${(j.planos || []).map((x) => esc(x.dominio)).join(", ") || "—"}</td></tr>
    <tr><td>Receita</td><td>${(j.receitas || []).map((r) => `${esc(r.farmaco)} (${esc(r.status)})`).join(", ") || "—"}</td></tr>
    <tr><td>Eventos</td><td>${(j.eventos || []).map((e) => `${esc(e.codigo)}${e.notificar_vigimed ? " · VigiMed" : ""}`).join(", ") || "—"}</td></tr>
    <tr><td>Agenda</td><td>${(j.seguimentos || []).filter((s) => s.status === "agendado").map((s) => `${esc(s.tipo)} ${new Date(s.agendado_para).toLocaleDateString("pt-BR")}`).join("<br>") || "—"}</td></tr></table>`;
}


$("#bClip").onclick = () => anexarNoCelular();
