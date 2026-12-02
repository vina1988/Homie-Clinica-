/**
 * mapa-landing.ts — respostas do questionário curto da landing (homiesaude) → campos do motor clínico (triagem_inicial).
 *
 * Adaptado do kit da landing. Regra de segurança: só preenche no motor o que é inequívoco.
 * O que a landing pergunta de forma agrupada (ex.: "diabetes" pode ser pré-diabetes, tipo 1 ou tipo 2;
 * "pancreatite ou vesícula") NÃO é marcado como respondido: o WhatsApp pergunta no formato do motor,
 * e o que o paciente marcou na landing vai para o médico ler (revisão).
 * Nenhuma pergunta de preferência de medicamento.
 */
export type RespostasLanding = {
  objetivos?: string[];
  altura_cm?: string | number | null;
  peso_kg?: string | number | null;
  condicoes?: string[];            // diabetes | hipertensao | dislipidemia | apneia | tireoide | pancreatite_vesicula | nenhuma
  gestacao?: string | null;        // sim | nao | nao_se_aplica
  medicamentos_em_uso?: string;
  sem_exames?: boolean;
  exames_pelo_whatsapp?: boolean;
  pressao_casa?: string;
};

const ROTULO: Record<string, string> = { diabetes: "diabetes", hipertensao: "pressão alta", dislipidemia: "colesterol alto", apneia: "apneia do sono", tireoide: "tireoide", pancreatite_vesicula: "pancreatite ou vesícula" };

const num = (v: unknown, min: number, max: number) => {
  const n = parseFloat(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
};

export function mapearRespostasLanding(r: RespostasLanding) {
  const respostas: Record<string, unknown> = {};
  const peso = num(r.peso_kg, 35, 350), altura = num(r.altura_cm, 120, 230);
  if (peso !== undefined) respostas.peso_kg = peso;
  if (altura !== undefined) respostas.altura_cm = altura;
  if (r.gestacao === "sim") respostas.gestante = true;
  else if (r.gestacao === "nao" || r.gestacao === "nao_se_aplica") respostas.gestante = false;
  const pa = String(r.pressao_casa ?? "").trim();
  if (pa) respostas.pa_autorrelato = pa.slice(0, 200);

  const cond = (r.condicoes ?? []).filter((x) => x !== "nenhuma");
  const revisar: { rotulo: string; valor: string; grave: boolean }[] = [];
  if (cond.length) revisar.push({ rotulo: "Condições marcadas na landing", valor: cond.map((c) => ROTULO[c] ?? c).join(", "), grave: cond.includes("pancreatite_vesicula") });
  const meds = String(r.medicamentos_em_uso ?? "").trim();
  if (meds) revisar.push({ rotulo: "Medicamentos em uso (texto livre)", valor: meds.slice(0, 500), grave: false });

  const extras = {
    origem_questionario: "landing-v1",
    objetivos: (r.objetivos ?? []).slice(0, 6),
    condicoes_landing: cond,
    nenhuma_condicao: (r.condicoes ?? []).includes("nenhuma"),
    exames: { sem_exames_recentes: !!r.sem_exames, enviara_pelo_whatsapp: !!r.exames_pelo_whatsapp },
  };
  return { respostas, revisar, extras };
}
