// Gera supabase/migrations/..._seed.sql a partir das definições em TypeScript (fonte única de verdade).
import { writeFileSync } from "node:fs";
import { QUESTIONARIOS } from "../supabase/functions/_shared/questionarios.ts";

const q = (s: string | null | undefined) => (s == null ? "null" : `'${String(s).replace(/'/g, "''")}'`);

type Ref = [codigo: string, fonte: string, titulo: string, classe: string | null, nivel: string | null, implementacao: string, status?: string];
const refs: Ref[] = [
  // OMS — 7 critérios de conformidade (guideline GLP-1, 01/12/2025)
  ["OMS C1", "OMS", "Obesidade como doença crônica, com diagnóstico, estadiamento e cuidado contínuo", null, null, "Etapas da jornada (pacientes.etapa), avaliação com estadiamento (N4), prontuário"],
  ["OMS C2", "OMS", "Tratamento ≥ 6 meses com monitoramento periódico de resposta e eventos adversos", null, null, "Check-in semanal, avaliarRetorno (N7), v_conformidade.ok_oms_c2_monitoramento"],
  ["OMS C3", "OMS", "Aconselhamento de estilo de vida como padrão mínimo; terapia comportamental como cointervenção", null, null, "plano_multidisciplinar gerado em toda avaliação; planos_cuidado nutricional/físico/mental; v_conformidade"],
  ["OMS C4", "OMS", "Prescrição qualificada e cadeia de suprimento regulada", null, null, "Trigger receitas: só médico ativo; farmaco restrito a produtos com bula para obesidade; flag GLP1_SEM_RECEITA"],
  ["OMS C5", "OMS", "Exclusão de gestantes; contraindicações de bula", null, null, "N2 bloqueios absolutos; evento 'gravidez' no seguimento"],
  ["OMS C6", "OMS", "Priorização por risco de morbimortalidade, com equidade", null, null, "Prioridade e SLA por cenário clínico (N4); fila v_fila_clinica"],
  ["OMS C7", "OMS", "Registro, monitoramento de resultados e notificação de eventos adversos", null, null, "eventos_adversos.notificar_vigimed; v_indicadores; auditoria"],
  // 9 blocos
  ["B1", "Protocolo", "Diagnóstico e estadiamento", null, null, "IMC, RCE, comorbidades, STOP-Bang, FIB-4"],
  ["B2", "Protocolo", "Elegibilidade e exclusões", null, null, "N1, N2, N3 do motor"],
  ["B3", "Protocolo", "Avaliação pré-tratamento", null, null, "PHQ-9, SCOFF, AUDIT-C, SARC-F; exames sugeridos (N5)"],
  ["B4", "Protocolo", "Escolha do fármaco por cenário", null, null, "sugestao_para_medico (N6), decisão do médico"],
  ["B5", "Protocolo", "Titulação (bula)", null, null, "TITULACAO no motor; receitas.esquema"],
  ["B6", "Protocolo", "Monitoramento e resposta", null, null, "avaliarRetorno: perda %, adesão, resposta insuficiente"],
  ["B7", "Protocolo", "Eventos adversos e sinais de alerta", null, null, "EVENTOS + triarTexto (determinístico, antes do LLM)"],
  ["B8", "Protocolo", "Manutenção e descontinuação", null, null, "OBESIDADE_CONTROLADA; plano de descontinuação no retorno", "parcial"],
  ["B9", "Protocolo", "Camada de telessaúde", null, null, "Rota consulta_sincrona; teleconsulta; presencial quando indicada ou pedida"],
  // ABESO 2026 — recomendações transcritas no protocolo v0
  ["ABESO R1", "ABESO 2026", "Mudança de estilo de vida sempre associada ao tratamento farmacológico", "I", "A", "plano_multidisciplinar obrigatório"],
  ["ABESO R2", "ABESO 2026", "Aconselhamento nutricional para padrão cardiometabolicamente saudável", "I", "B", "Plano nutricional; check-in de proteína"],
  ["ABESO R3", "ABESO 2026", "Reduzir sedentarismo; 150–300 min/semana aeróbico + resistido", "I", "B", "Plano físico; check-in de treino"],
  ["ABESO R4", "ABESO 2026", "Farmacoterapia com IMC ≥ 30, ou ≥ 27 com complicação", "I", "A", "N1"],
  ["ABESO R5", "ABESO 2026", "Considerar farmacoterapia com cintura/RCE > 0,5 e complicações, independentemente do IMC", "IIb", "C", "Flag informativa; fora da telemedicina por política (cintura autoinformada)", "fora_escopo_v1"],
  ["ABESO R6", "ABESO 2026", "Metas: comorbidades, risco cardiometabólico, qualidade de vida, gordura corporal", "I", "A", "planos_cuidado.metas"],
  ["ABESO R7", "ABESO 2026", "Perda ≥ 10% para a maioria", "IIa", "B", "OBESIDADE_CONTROLADA; RESPOSTA_INSUFICIENTE"],
  ["ABESO R8", "ABESO 2026", "Peso máximo na vida e obesidade reduzida/controlada para avaliar resposta", "IIb", "C", "Pergunta peso_max_vida_kg", "parcial"],
  ["ABESO R9", "ABESO 2026", "Preferir alta potência (semaglutida, tirzepatida)", "IIa", "C", "Sugestão padrão N6"],
  ["ABESO R10", "ABESO 2026", "Sem alta potência: escolher por comorbidade, segurança, custo", "IIb", "C", "Liraglutida como alternativa"],
  ["ABESO R11", "ABESO 2026", "Combinações por especialista; nunca dois incretinomiméticos", "IIb", "C", "Flag OUTRO_GLP1; v1 sem combinações", "fora_escopo_v1"],
  ["ABESO R12", "ABESO 2026", "Tratamento farmacológico de longo prazo para manutenção, com reavaliação", null, null, "Manutenção (B8)", "parcial"],
  ["ABESO R17", "ABESO 2026", "GLP-1 em obesidade com pré-diabetes", "I", "A", "Cenário pre_diabetes → tirzepatida sugerida"],
  ["ABESO R28", "ABESO 2026", "Rastreio de sarcopenia antes de iniciar em ≥ 60 anos ou risco", "I", null, "SARC-F condicional; flag SARCOPENIA"],
  ["ABESO R30", "ABESO 2026", "Não usar fármacos sem evidência", "III", null, "Lista fechada de fármacos em receitas.farmaco"],
  ["ABESO R31", "ABESO 2026", "Off-label aceitos (topiramato, bupropiona, lisdexanfetamina, metformina)", null, null, "v1 sem off-label", "fora_escopo_v1"],
  ["ABESO R32", "ABESO 2026", "Não usar formulações manipuladas", "III", null, "Lista fechada; flag GLP1_SEM_RECEITA"],
  // Normas
  ["Lei 14.510/2022", "Lei", "Telessaúde: autonomia do profissional (26-C), consentimento livre e esclarecido (26-G, I), direito de recusa e presencial quando solicitado (26-A, III)", null, null, "Consentimento telessaude; presencial indicada pelo médico ou pedida pelo paciente; v_conformidade"],
  ["CFM 2.314/2022", "CFM", "Telemedicina: presencial ≤ 180 dias em doença crônica (art. 6º, §2º)", null, null, "Não aplicada por decisão da direção técnica (17/11/2026), com base na Lei 14.510/2022; risco de fiscalização pelo CRM registrado", "fora_escopo_v1"],
  ["CFM 2.454/2026", "CFM", "IA na medicina: apoio, supervisão humana, transparência, auditabilidade", null, null, "interacoes_ia; aviso ao paciente; avaliacoes.decisao_medica"],
  ["CFM 2.336/2023", "CFM", "Publicidade médica (nome e CRM do diretor técnico)", null, null, "Mensagens de apresentação incluem DT e CRM (configurável)"],
  ["LGPD art. 11", "LGPD", "Dados pessoais sensíveis de saúde", null, null, "Consentimento específico; RLS; dados em sa-east-1"],
  ["Anvisa RDC 973/2025", "Anvisa", "Retenção de receita de GLP-1; validade de 90 dias", null, null, "receitas.validade_dias = 90; renovação só com revisão"],
];

let sql = "-- Seed gerado por scripts/gerar-seed.ts. Não editar à mão.\n\n";
sql += "insert into clinica.referencias_protocolo (codigo, fonte, titulo, classe, nivel, implementacao, status) values\n";
sql += refs.map((r) => `(${q(r[0])}, ${q(r[1])}, ${q(r[2])}, ${q(r[3])}, ${q(r[4])}, ${q(r[5])}, ${q(r[6] ?? "implementado")})`).join(",\n");
sql += "\non conflict (codigo) do update set titulo = excluded.titulo, implementacao = excluded.implementacao, status = excluded.status;\n\n";

const faltantes = Array.from({ length: 32 }, (_, i) => `ABESO R${i + 1}`).filter((c) => !refs.some((r) => r[0] === c));
sql += `-- Recomendações ABESO ainda não transcritas no protocolo v0 (preencher a partir do PDF de 20/03/2026):\n`;
sql += "insert into clinica.referencias_protocolo (codigo, fonte, titulo, status) values\n";
sql += faltantes.map((c) => `(${q(c)}, 'ABESO 2026', 'A transcrever da diretriz', 'pendente')`).join(",\n");
sql += "\non conflict (codigo) do nothing;\n\n";

for (const qq of Object.values(QUESTIONARIOS)) {
  sql += `insert into clinica.questionarios (id, versao, dominio, titulo, definicao) values (${q(qq.id)}, ${qq.versao}, ${q(qq.dominio)}, ${q(qq.titulo)}, ${q(JSON.stringify(qq))}::jsonb)\non conflict (id, versao) do update set definicao = excluded.definicao;\n`;
}
writeFileSync("supabase/migrations/20261117000003_seed.sql", sql);
console.log(`seed: ${refs.length} referências, ${faltantes.length} pendentes, ${Object.keys(QUESTIONARIOS).length} questionários`);
