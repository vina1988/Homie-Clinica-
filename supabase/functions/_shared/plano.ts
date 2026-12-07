/**
 * Plano terapêutico do paciente (medicina do estilo de vida + tratamento).
 * Seções montadas por regra a partir dos dados do prontuário; a equipe marca o que entra e edita; a IA só sugere
 * a abertura, os micro-hábitos e as estratégias (revisados pelo profissional antes de publicar).
 * Referências: ABESO 2026 (R1–R3, R7, R12, R28–R29), Guia Alimentar (MS 2014), Guia de Atividade Física (MS 2021),
 * pilares da medicina do estilo de vida (CBMEV / Lifestyle Medicine Global Alliance).
 */
// deno-lint-ignore-file no-explicit-any
import { DEGRAUS, NOME_FARMACO, type Farmaco } from "./seguimento.ts";
import { MARCA } from "./marca.ts";

export type Pilar = "alimentacao" | "atividade_fisica" | "sono" | "estresse_saude_mental" | "substancias" | "relacoes" | "tratamento" | "obesidade" | "habitos";
export interface Conteudo {
  id: string; titulo: string; fonte: string; tipo: string; url: string; descricao?: string | null; parceiro?: boolean; pilar: Pilar;
  formato?: "curto" | "medio" | "longo" | null; duracao_min?: number | null; fases?: string[]; estagios?: string[];
  objetivo?: "aprender" | "praticar" | "inspirar" | null; idioma?: string | null; onde_acessar?: string | null; gratuito?: boolean | null;
  video_id?: string | null; avisos?: string | null; motivo_curadoria?: string | null;
  /** Preenchido na seleção: por que este conteúdo foi escolhido para este paciente (frase para o paciente). */
  por_que?: string; ocasiao?: "hoje" | "semana" | "inspirar";
}
export interface ItemCheck { id: string; texto: string; pilar?: Pilar }
export interface ConteudoSecao {
  intro?: string; itens?: string[]; destaque?: string; metas?: { rotulo: string; valor: string; detalhe?: string }[];
  semana?: { dia: string; itens: string[] }[]; checklist?: ItemCheck[]; conteudos?: Conteudo[]; passos?: { rotulo: string; detalhe: string }[];
}
export interface Secao { id: string; titulo: string; icone: string; cor: string; pilar?: Pilar; incluir: boolean; motivo: string; obrigatoria?: boolean; conteudo: ConteudoSecao }

/** Estágios de mudança (Prochaska e DiClemente). A conduta muda conforme o estágio: conscientizar antes, planejar na preparação,
 *  reforçar e controlar gatilhos na ação, prevenir recaída na manutenção. Evidência: ajuda a adaptar a abordagem, mas sozinho
 *  não garante perda de peso sustentada (Cochrane, Mastellos 2014, PMID 24500864). */
export type Estagio = "pre_contemplacao" | "contemplacao" | "preparacao" | "acao" | "manutencao";
export const ESTAGIO: Record<Estagio, { nome: string; paciente: string; foco: string }> = {
  pre_contemplacao: { nome: "Pré-contemplação", paciente: "Tudo bem se mudar isso ainda não é prioridade. Vamos começar entendendo, sem pressão.", foco: "informar, sem cobrar: benefícios concretos para a vida do paciente; nenhuma meta obrigatória" },
  contemplacao: { nome: "Contemplação", paciente: "Você já pensa em mudar. Vamos pesar juntos o que ganha e o que custa, e escolher um primeiro passo.", foco: "prós e contras, reforçar a confiança, um passo bem pequeno" },
  preparacao: { nome: "Preparação", paciente: "Você está pronto para começar. Data marcada e um plano simples fazem toda a diferença.", foco: "compromisso com data, plano concreto, preparar o ambiente" },
  acao: { nome: "Ação", paciente: "Você já está mudando. Agora é proteger o que conquistou e lidar com os gatilhos.", foco: "reforço positivo, controle de gatilhos, substituir hábitos, apoio" },
  manutencao: { nome: "Manutenção", paciente: "Você já mantém esse hábito. Vamos cuidar para ele resistir às semanas difíceis.", foco: "prevenção de recaída, variar para não cansar, plano para dias difíceis" },
};
const precoce = (e?: Estagio | null) => e === "pre_contemplacao" || e === "contemplacao";

export interface DadosPlano {
  primeiro_nome: string;
  idade?: number | null; sexo?: string | null;
  peso_kg?: number | null; imc?: number | null;
  objetivo?: string | null;
  atividade_min?: number | null; resistido_vezes?: number | null; proteina_refeicoes?: number | null;
  tabagismo?: string | null; auditc_total?: number | null; phq?: number | null; stopbang_alto?: boolean | null; sarcf_positivo?: boolean | null;
  gi_previo?: string[]; tentativas?: string[]; reganho?: string | null;
  comorbidades?: string[];
  farmaco?: Farmaco | null; dose_inicial_mg?: number | null; dia_aplicacao?: string | null;
  plano_multidisciplinar?: { dominio: string; acao: string }[];
  estagio_alimentacao?: Estagio | null; estagio_atividade?: Estagio | null;
  exames_pendentes?: boolean;
  gestacao?: string | null; // nenhuma | gravida | amamentando | planeja (da triagem)
  proximos?: { tipo: string; quando: string }[];
  /** Fase da jornada para a curadoria: avaliacao | tratamento | manutencao | sem_medicacao */
  fase?: string | null;
  conteudos: Conteudo[];
}

const fmt = (n: number) => String(Math.round(n * 10) / 10).replace(".", ",");
const pesoMeta = (peso: number, pct: number) => fmt(peso * (1 - pct / 100));

/** Catálogo de seções e regra de inclusão padrão. A equipe pode marcar ou desmarcar qualquer uma, menos as obrigatórias. */
export function montarSecoes(d: DadosPlano): Secao[] {
  const s: Secao[] = [];
  const temRx = !!d.farmaco;

  s.push({ id: "abertura", titulo: "Seu plano, seu porquê", icone: "✦", cor: "#0f766e", incluir: true, obrigatoria: true, motivo: "Sempre: vincula o plano ao objetivo do paciente",
    conteudo: { intro: `${d.primeiro_nome}, este é o seu plano de cuidado. Ele foi feito pela equipe da ${MARCA.nome} a partir das suas respostas e vai mudar junto com você.`,
      ...(d.objetivo ? { destaque: `O que te move: “${d.objetivo}”` } : {}) } });

  const metas: ConteudoSecao["metas"] = [];
  // Meta de perda de peso só com IMC de sobrepeso ou obesidade e fora de gestação e amamentação; nos demais, a meta é de saúde e composição corporal
  const semMetaDePeso = (d.imc != null && d.imc < 25) || ["gravida", "amamentando"].includes(String(d.gestacao ?? ""));
  if (d.peso_kg && !semMetaDePeso) metas.push({ rotulo: "Primeira meta de peso", valor: `${pesoMeta(d.peso_kg, 5)} kg`, detalhe: "5% do peso atual, em 3 a 6 meses. Depois o médico define a próxima meta com você." }); // ABESO R7: considerar ≥ 10% para a maioria; meta seguinte definida na consulta
  else if (d.peso_kg) metas.push({ rotulo: "Peso", valor: "Manter com saúde", detalhe: d.gestacao === "amamentando" ? "Na amamentação, o foco é comer bem e ganhar disposição, sem dieta restritiva." : "O foco é força, disposição e hábitos, não a balança." });
  metas.push({ rotulo: "Movimento", valor: "150 min/semana", detalhe: "Somando caminhadas e atividades. Chegamos lá aos poucos." });
  metas.push({ rotulo: "Força", valor: "2 a 3 treinos", detalhe: semMetaDePeso ? "Por semana. Fortalece músculos e ossos e dá disposição." : "Por semana. Protege os músculos enquanto você perde gordura." });
  metas.push({ rotulo: "Sono", valor: "7 a 9 horas", detalhe: "Por noite. Dormir bem ajuda a controlar a fome e o humor." });
  s.push({ id: "metas", titulo: "Suas metas", icone: "◎", cor: "#2563eb", incluir: true, motivo: "Sempre: metas de resultado e de hábito", conteudo: { metas } });

  if (temRx) {
    const g = DEGRAUS[d.farmaco!];
    const passos = g.mg.map((mg, i) => ({ rotulo: `${fmt(mg)} ${g.unidade}`, detalhe: i === 0 ? "Início" : i === g.mg.length - 1 ? "Dose máxima, se indicada" : `Depois de pelo menos ${g.semanas_min} ${g.semanas_min === 1 ? "semana" : "semanas"} na dose anterior, se o médico liberar` }));
    s.push({ id: "tratamento", titulo: "Seu tratamento", icone: "✚", cor: "#7c3aed", pilar: "tratamento", incluir: true, motivo: "Há receita: mostra o esquema e como usar",
      conteudo: { intro: `Medicamento: ${NOME_FARMACO[d.farmaco!]}. A dose sobe aos poucos para o corpo se acostumar. Cada aumento é decidido pelo médico, com base nos seus check-ins.`,
        passos, itens: [
          d.dia_aplicacao ? `Aplique sempre no mesmo dia: ${d.dia_aplicacao}.` : "Escolha um dia fixo da semana para aplicar e avise a equipe.",
          "Troque o local da aplicação a cada vez (barriga, coxa ou braço).",
          "Esqueceu uma dose? Não aplique em dobro: escreva para a equipe antes.",
          "Guarde a caneta como orienta a bula e a farmácia.",
        ] } });
  }

  const protItens = [
    "Monte o prato com comida de verdade: arroz, feijão, legumes, verduras, frutas, ovos, carnes, peixes e leite.",
    "Coloque uma fonte de proteína em todas as refeições (ovo, frango, peixe, carne, iogurte, queijo, feijão, lentilha).",
    "Evite ultraprocessados no dia a dia (refrigerante, biscoito recheado, salgadinho, embutidos).",
    "Beba água ao longo do dia; tenha uma garrafa sempre por perto.",
  ];
  if (temRx) protItens.push("Com o remédio, a fome diminui: coma devagar, em porções menores, e pare quando estiver satisfeito.");
  s.push({ id: "alimentacao", titulo: "Alimentação", icone: "◐", cor: "#16a34a", pilar: "alimentacao", incluir: true, motivo: `Sempre: pilar da medicina do estilo de vida (ABESO R1–R2)${d.estagio_alimentacao ? ` · estágio: ${ESTAGIO[d.estagio_alimentacao].nome}` : ""}`,
    conteudo: { intro: [d.estagio_alimentacao ? ESTAGIO[d.estagio_alimentacao].paciente : "", (d.proteina_refeicoes ?? 3) <= 1 ? "Hoje a proteína aparece pouco nas suas refeições. Esse é o primeiro ajuste." : "Você já tem uma boa base. Vamos fortalecer o que funciona."].filter(Boolean).join(" "),
      itens: precoce(d.estagio_alimentacao) ? protItens.slice(0, 2) : protItens } });

  const min = d.atividade_min ?? 0;
  const prox = min >= 150 ? "Manter e variar" : `Subir para ${Math.min(150, Math.max(min + 30, 60))} min por semana nas próximas 4 semanas`;
  const prox2 = d.estagio_atividade === "pre_contemplacao" ? "pensar em uma atividade de que você gostaria, sem compromisso" : d.estagio_atividade === "contemplacao" ? "experimentar uma caminhada de 10 minutos nesta semana" : prox;
  s.push({ id: "atividade", titulo: "Movimento e força", icone: "↗", cor: "#ea580c", pilar: "atividade_fisica", incluir: true, motivo: `Sempre: ABESO R3; Guia de Atividade Física (MS)${d.estagio_atividade ? ` · estágio: ${ESTAGIO[d.estagio_atividade].nome}` : ""}`,
    conteudo: { intro: `${d.estagio_atividade ? ESTAGIO[d.estagio_atividade].paciente + " " : ""}Hoje: cerca de ${min} min por semana${(d.resistido_vezes ?? 0) ? ` e ${d.resistido_vezes} treino(s) de força` : ", sem treino de força"}. Próximo passo: ${prox2}.`,
      itens: [
        "Caminhar conta. Comece com 10 minutos depois das refeições.",
        (d.resistido_vezes ?? 0) === 0 ? "Comece a força com 2 treinos curtos por semana (agachamento na cadeira, flexão na parede, elástico)." : "Mantenha a força 2 a 3 vezes por semana, aumentando a carga aos poucos.",
        "Menos tempo sentado: levante a cada hora por 2 a 3 minutos.",
        ...(d.sarcf_positivo ? ["Seu teste de força pediu atenção: o educador físico vai montar um plano específico."] : []),
      ] } });

  s.push({ id: "sono", titulo: "Sono", icone: "☾", cor: "#4f46e5", pilar: "sono", incluir: true, motivo: d.stopbang_alto ? "Ronco/apneia sinalizados no rastreio" : "Padrão: pilar do estilo de vida",
    conteudo: { itens: [
      "Durma e acorde em horários parecidos, inclusive no fim de semana.",
      "Desligue as telas 1 hora antes de deitar.",
      "Evite café depois das 16h e refeições pesadas à noite.",
      ...(d.stopbang_alto ? ["Você contou que ronca ou para de respirar dormindo: vamos investigar apneia do sono com o médico."] : []),
    ] } });

  const phq = d.phq ?? 0;
  s.push({ id: "mente", titulo: "Mente e emoções", icone: "❖", cor: "#db2777", pilar: "estresse_saude_mental", incluir: phq >= 5, motivo: phq >= 5 ? `Rastreio de humor pediu atenção (PHQ ${phq})` : "Opcional: rastreio de humor sem alteração",
    conteudo: { itens: [
      "Perceba a fome emocional: antes de comer, pergunte “é fome do corpo ou da cabeça?”.",
      "Reserve 5 minutos por dia para algo que te acalma (respiração, oração, música, caminhada).",
      "Recaídas fazem parte. Um dia ruim não apaga a sua evolução.",
      ...(phq >= 10 ? ["A psicologia da equipe vai conversar com você sobre o que apareceu no questionário."] : []),
    ] } });

  const subs: string[] = [];
  if ((d.auditc_total ?? 0) > 0) subs.push("Álcool: quanto menos, melhor. Com o remédio, ele pode piorar enjoo e aumentar o risco de pancreatite.");
  if (d.tabagismo === "atual") subs.push("Parar de fumar é o maior ganho de saúde possível. A equipe pode te ajudar com um plano para isso.");
  s.push({ id: "substancias", titulo: "Álcool e cigarro", icone: "◇", cor: "#64748b", pilar: "substancias", incluir: subs.length > 0, motivo: subs.length ? "Consumo informado na triagem" : "Opcional: sem consumo relevante",
    conteudo: { itens: subs.length ? subs : ["Continue assim: evitar álcool e cigarro protege o seu coração e o seu fígado."] } });

  s.push({ id: "relacoes", titulo: "Rede de apoio", icone: "❋", cor: "#0891b2", pilar: "relacoes", incluir: true, motivo: "Padrão: apoio social aumenta a adesão",
    conteudo: { itens: [
      "Escolha uma pessoa para ser sua parceira de jornada e conte para ela as suas metas.",
      "Combine refeições e caminhadas em família ou com amigos.",
      ...(d.reganho === "quase_tudo" || d.reganho === "parte" ? ["Você já emagreceu e voltou a ganhar: desta vez o plano inclui a fase de manutenção desde o começo."] : []),
    ] } });

  if (temRx) s.push({ id: "efeitos", titulo: "Se aparecer algum efeito", icone: "◌", cor: "#ca8a04", pilar: "tratamento", incluir: true, motivo: "Há tratamento: efeitos gastrointestinais são comuns no início",
    conteudo: { itens: [
      "Enjoo: coma menos de cada vez, devagar, e evite frituras e gordura.",
      "Intestino preso: mais água, fibras (verduras, frutas, feijão) e movimento.",
      "Diarreia: hidrate-se bem e avise a equipe se durar mais de 2 dias.",
      ...((d.gi_previo ?? []).length ? ["Você já tem sintomas digestivos: o médico pode subir a dose mais devagar."] : []),
    ] } });

  s.push({ id: "alerta", titulo: "Sinais de alerta", icone: "!", cor: "#dc2626", incluir: temRx, obrigatoria: temRx,
    motivo: temRx ? "Obrigatória: há medicação prescrita (segurança do paciente)" : "Opcional: sem medicação prescrita; os sinais abaixo são do uso de medicação",
    conteudo: temRx ? { destaque: "Procure o pronto-socorro ou ligue 192 se tiver:", itens: [
      "Dor forte na barriga, que não passa ou vai para as costas.",
      "Vômitos que não param ou sinais de desidratação.",
      "Pele ou olhos amarelados.",
      "Alteração súbita da visão.",
      "Pensamentos de se machucar: ligue 188 (CVV, 24 horas, gratuito).",
    ], intro: "Depois, avise a equipe pelo WhatsApp." } : { destaque: "Se precisar de ajuda:", itens: [
      "Em emergência, ligue 192 (SAMU).",
      "Pensamentos de se machucar: ligue 188 (CVV, 24 horas, gratuito).",
    ], intro: "Para qualquer dúvida, fale com a equipe pelo WhatsApp." } });

  const semana: ConteudoSecao["semana"] = [
    { dia: "Segunda", itens: ["Check-in no WhatsApp (1 minuto)", "Treino de força"] },
    { dia: "Terça", itens: ["Caminhada de 20 min"] },
    { dia: "Quarta", itens: ["Treino de força"] },
    { dia: "Quinta", itens: ["Caminhada de 20 min"] },
    { dia: "Sexta", itens: ["Treino de força ou atividade que você gosta"] },
    { dia: "Sábado", itens: ["Atividade em família ou ao ar livre"] },
    { dia: "Domingo", itens: ["Planejar as refeições da semana"] },
  ];
  if (d.dia_aplicacao) { const x = semana.find((w) => w.dia.toLowerCase() === d.dia_aplicacao!.toLowerCase()); if (x) x.itens.unshift("Aplicação do medicamento"); }
  s.push({ id: "semana", titulo: "Sua semana", icone: "▦", cor: "#0f766e", incluir: true, motivo: "Padrão: rotina concreta facilita o hábito", conteudo: { semana } });

  const passosAcomp = [
    { rotulo: "Check-in semanal", detalhe: "Peso, dose, sintomas e hábitos, pelo WhatsApp." },
    { rotulo: "Revisão médica", detalhe: "A cada mudança de dose ou quando algo pedir atenção." },
    ...(d.exames_pendentes ? [{ rotulo: "Exames", detalhe: "Envie seus exames pelo menu > Enviar exame ou foto." }] : []),
    ...(d.proximos ?? []).map((p) => ({ rotulo: p.tipo, detalhe: p.quando })),
  ];
  s.push({ id: "acompanhamento", titulo: "Seu time e próximos passos", icone: "⚑", cor: "#2563eb", incluir: true, motivo: "Sempre: quem cuida e quando",
    conteudo: { intro: "Médico, enfermagem, nutrição, psicologia e educação física acompanham você pelo mesmo canal.", passos: passosAcomp } });

  const ea = d.estagio_alimentacao, et = d.estagio_atividade;
  const chk: ItemCheck[] = [
    ea === "pre_contemplacao" ? { id: "prato_foto", texto: "Reparar no meu prato: o que tem de proteína?", pilar: "alimentacao" } : { id: "proteina", texto: ea === "contemplacao" ? "Proteína no café da manhã" : "Proteína em todas as refeições", pilar: "alimentacao" },
    et === "pre_contemplacao" ? { id: "gosto", texto: "Pensar em uma atividade de que eu gostaria", pilar: "atividade_fisica" } : { id: "caminhada", texto: "Caminhar 10 minutos depois do almoço", pilar: "atividade_fisica" },
    ...(precoce(et) ? [] : [{ id: "forca", texto: et === "manutencao" ? "Variar o treino de força nesta semana" : "2 treinos de força nesta semana", pilar: "atividade_fisica" as Pilar }]),
    { id: "agua", texto: "Garrafa de água sempre comigo", pilar: "alimentacao" },
    { id: "telas", texto: "Sem telas 1 hora antes de dormir", pilar: "sono" },
    { id: "checkin", texto: "Fazer o check-in semanal", pilar: "tratamento" },
  ];
  s.push({ id: "compromissos", titulo: "Meus compromissos", icone: "☑", cor: "#16a34a", incluir: true, motivo: "Padrão: marcar o que cumpriu reforça o hábito", conteudo: { checklist: chk, intro: "Marque o que você cumpriu. A equipe acompanha e comemora com você." } });

  const escolhidos = selecionarConteudos(d);
  s.push({ id: "aprender", titulo: "Para assistir, ler e se inspirar", icone: "▶", cor: "#9333ea", incluir: escolhidos.length > 0,
    motivo: escolhidos.length ? `Curadoria: ${escolhidos.length} de ${d.conteudos.length} aprovados, escolhidos pelos pilares, fase e estágio do paciente` : "Sem conteúdos aprovados que combinem com este paciente",
    conteudo: { conteudos: escolhidos, intro: "Escolhemos para você: algo curto para hoje, algo maior para o fim de semana e uma leitura ou filme para inspirar. Tudo é opcional." } });

  return s;
}

/** Prompt da IA: só sugere abertura, micro-hábitos e estratégias; nunca dose, diagnóstico ou elegibilidade. */
export function promptPersonalizacao(d: DadosPlano) {
  const system = `Você ajuda a equipe da ${MARCA.nome} (${MARCA.descricao}) a personalizar o plano de cuidado de um paciente, no modelo da medicina do estilo de vida.
Escreva em português do Brasil, tom acolhedor, frases curtas, sem jargão, sem culpa e sem estigma de peso.
NÃO fale de dose, troca ou ajuste de medicamento, diagnóstico, exames ou elegibilidade. NÃO prometa resultado. NÃO cite marcas.
Use técnicas de mudança de comportamento com evidência: metas pequenas e específicas (SMART), intenção de implementação ("quando X, eu vou Y"), plano para obstáculos, automonitoramento e reforço positivo.
Responda SOMENTE JSON: {"abertura": "2 a 3 frases ligando o plano ao objetivo do paciente", "micro_habitos": [{"texto": "hábito pequeno e mensurável (até 60 caracteres)", "pilar": "alimentacao|atividade_fisica|sono|estresse_saude_mental|relacoes"}], "estrategias": ["até 4 estratégias práticas no formato 'Quando..., eu vou...'"], "obstaculos": [{"obstaculo": "", "plano": ""}]}
Adapte ao estágio de mudança (modelo transteórico de Prochaska) de cada comportamento: pré-contemplação = informar e despertar interesse, sem metas cobradas; contemplação = prós e contras e um passo mínimo; preparação = data e plano concreto; ação = reforço e controle de gatilhos; manutenção = prevenção de recaída.
Se o IMC for menor que 25, ou houver gestação ou amamentação, NÃO proponha perda de peso nem restrição calórica: o foco é alimentação de qualidade, força, sono e bem-estar.
Gere 3 a 5 micro-hábitos e até 3 obstáculos prováveis para este paciente.`;
  const user = `DADOS (sem identificação): ${JSON.stringify({ idade: d.idade, sexo: d.sexo, imc: d.imc, objetivo: d.objetivo, atividade_min_semana: d.atividade_min, treinos_forca: d.resistido_vezes,
    refeicoes_com_proteina: d.proteina_refeicoes, tabagismo: d.tabagismo, alcool_auditc: d.auditc_total, humor_phq: d.phq, ronco_apneia: d.stopbang_alto, tentativas_previas: d.tentativas, reganho: d.reganho,
    sintomas_digestivos_previos: d.gi_previo, em_tratamento_medicamentoso: !!d.farmaco, gestacao_ou_amamentacao: d.gestacao && d.gestacao !== "nenhuma" ? d.gestacao : null,
    estagio_mudanca_alimentacao: d.estagio_alimentacao ? ESTAGIO[d.estagio_alimentacao].nome : null, estagio_mudanca_atividade: d.estagio_atividade ? ESTAGIO[d.estagio_atividade].nome : null })}`;
  return { system, user };
}

/** Versão para o paciente: só seções incluídas e só o necessário (sem dados de identificação além do primeiro nome). */
export function versaoPaciente(plano: any, extra: { primeiro_nome: string; profissional?: string | null; marcacoes: Record<string, boolean> }) {
  return {
    primeiro_nome: extra.primeiro_nome, versao: plano.versao, publicado_em: plano.publicado_em, profissional: extra.profissional ?? null,
    personalizacao: plano.personalizacao ?? {}, marcacoes: extra.marcacoes, clinica: { nome: MARCA.nome, descricao: MARCA.descricao },
    // nota interna da curadoria (avisos, motivo, fases, estágios) não vai para o paciente
    // seção de conteúdos sem nenhum item não vai para o paciente (ficaria só a frase de abertura)
    secoes: (plano.secoes as Secao[]).filter((x) => x.incluir && !(x.id === "aprender" && !(x.conteudo?.conteudos ?? []).length)).map(({ motivo: _m, incluir: _i, ...resto }) => resto.conteudo?.conteudos
      ? { ...resto, conteudo: { ...resto.conteudo, conteudos: resto.conteudo.conteudos.map(({ avisos: _a, motivo_curadoria: _mc, fases: _f, estagios: _e, ...c }) => c) } } : resto),
  };
}

export const novoToken = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

// ---------- Curadoria: escolhe poucos conteúdos que façam sentido para ESTE paciente ----------
const POR_QUE: Record<Pilar, string> = {
  alimentacao: "Para entender melhor o que vai no prato, sem dieta da moda.",
  atividade_fisica: "Para dar o próximo passo no movimento, no seu ritmo.",
  sono: "Dormir bem ajuda a controlar a fome e a disposição.",
  estresse_saude_mental: "Para lidar com estresse, culpa e fome emocional com mais gentileza.",
  substancias: "Para pensar no álcool e no cigarro sem julgamento.",
  relacoes: "Inspiração de estilo de vida: movimento, comida simples, propósito e vínculos.",
  tratamento: "Para entender o seu tratamento.",
  obesidade: "Obesidade é biologia, não falta de força de vontade.",
  habitos: "Mudança que dura é feita de hábitos pequenos e repetidos.",
};

/** Peso de cada pilar para o paciente (dados do prontuário e do questionário). */
export function pesosPilar(d: DadosPlano): Record<Pilar, number> {
  const phq = d.phq ?? 0, min = d.atividade_min ?? 0;
  return {
    alimentacao: 2 + (precoce(d.estagio_alimentacao) ? 1 : 0) + ((d.proteina_refeicoes ?? 3) <= 1 ? 1 : 0),
    atividade_fisica: 2 + (min < 150 ? 1 : 0) + ((d.resistido_vezes ?? 0) === 0 ? 1 : 0) + (d.sarcf_positivo ? 1 : 0),
    sono: 1 + (d.stopbang_alto ? 2 : 0),
    estresse_saude_mental: 1 + (phq >= 5 ? 2 : 0) + (phq >= 10 ? 1 : 0),
    habitos: 2 + (d.reganho ? 1 : 0) + ((d.tentativas ?? []).length >= 2 ? 1 : 0),
    obesidade: d.fase === "avaliacao" || d.fase === "tratamento" ? 2 : 1,
    relacoes: d.fase === "manutencao" || d.fase === "sem_medicacao" ? 2 : 1,
    substancias: (d.auditc_total ?? 0) > 0 || (d.tabagismo && d.tabagismo !== "nunca") ? 2 : 0,
    tratamento: 1,
  };
}

function estagioDo(d: DadosPlano, p: Pilar): Estagio | null {
  if (p === "alimentacao") return d.estagio_alimentacao ?? null;
  if (p === "atividade_fisica") return d.estagio_atividade ?? null;
  return null;
}

/**
 * Regras: só aprovados; respeita fase e estágio quando o conteúdo os define; até 6 itens, no máximo 2 por pilar,
 * até 2 de inspiração, até 1 livro e até 2 longos; começa por um curto (o que dá para ver hoje).
 */
export function selecionarConteudos(d: DadosPlano, max = 6): Conteudo[] {
  const peso = pesosPilar(d);
  const cand = d.conteudos.filter((c) => {
    if (c.fases?.length && d.fase && !c.fases.includes(d.fase)) return false;
    const e = estagioDo(d, c.pilar);
    if (c.estagios?.length && e && !c.estagios.includes(e)) return false;
    return (peso[c.pilar] ?? 0) > 0;
  });
  const nota = (c: Conteudo) => (peso[c.pilar] ?? 0) * 10 + (c.formato === "curto" ? 3 : c.formato === "medio" ? 2 : 1) + (c.idioma === "pt-BR" ? 2 : 0) + (c.gratuito ? 1 : 0);
  const ord = [...cand].sort((a, b) => nota(b) - nota(a) || a.id.localeCompare(b.id));
  const out: Conteudo[] = [], porPilar: Record<string, number> = {};
  let insp = 0, livros = 0, longos = 0;
  const cabe = (c: Conteudo) => (porPilar[c.pilar] ?? 0) < 2 && (c.objetivo !== "inspirar" || insp < 2) && (c.tipo !== "livro" || livros < 1) && (c.formato !== "longo" || longos < 2);
  const add = (c: Conteudo) => {
    porPilar[c.pilar] = (porPilar[c.pilar] ?? 0) + 1; if (c.objetivo === "inspirar") insp++; if (c.tipo === "livro") livros++; if (c.formato === "longo") longos++;
    const ocasiao = c.formato === "curto" ? "hoje" : c.objetivo === "inspirar" || c.tipo === "livro" ? "inspirar" : "semana";
    out.push({ ...c, por_que: POR_QUE[c.pilar], ocasiao });
  };
  const curto = ord.find((c) => c.formato === "curto"); if (curto) add(curto);
  for (const c of ord) { if (out.length >= max) break; if (out.some((o) => o.id === c.id) || !cabe(c)) continue; add(c); }
  const ordem = { hoje: 0, semana: 1, inspirar: 2 } as const;
  return out.sort((a, b) => ordem[a.ocasiao!] - ordem[b.ocasiao!]);
}

/**
 * Mensagem de WhatsApp quando o plano é publicado. Na 2ª versão em diante diz que o plano foi atualizado
 * (antes repetia "está pronto!" a cada republicação, e o paciente recebia o mesmo anúncio duas vezes).
 */
export function textoPlanoPublicado(nome: string, versao: number | null | undefined): string {
  const n = String(nome ?? "").trim();
  if ((versao ?? 1) > 1) return `${n ? n + ", s" : "S"}eu plano de cuidado foi atualizado pela equipe. O link abaixo já mostra a versão nova e substitui o anterior. Você também encontra no menu > Meu plano.`;
  return `${n ? n + ", s" : "S"}eu plano de cuidado está pronto! Ele reúne suas metas, o passo a passo de cada semana e conteúdos para te ajudar. Guarde este link: você também encontra no menu > Meu plano.`;
}
