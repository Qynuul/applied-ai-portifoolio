// FlowSolar · normalização do parecer do revisor técnico (LLM).
// A IA NÃO recalcula o projeto: só aponta inconsistências. Se falhar ou fugir do
// contrato, o fluxo segue com "nao_revisado" e pede revisão manual.

const PARECERES = ['aprovado', 'aprovado_com_ressalvas', 'reprovado'];
const GRAVIDADES = ['alta', 'media', 'baixa'];

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');
const lista = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);

export function lerJSON(v) {
  if (v && typeof v === 'object') return v;
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = v.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  try { return JSON.parse(t); } catch { /* tenta entre chaves */ }
  const a = t.indexOf('{'); const z = t.lastIndexOf('}');
  if (a >= 0 && z > a) { try { return JSON.parse(t.slice(a, z + 1)); } catch { /* inválido */ } }
  return null;
}

export function consolidarRevisao(saidaLLM, { maxNotas = 8 } = {}) {
  const out = lerJSON(saidaLLM);
  if (!out || typeof out !== 'object') {
    return { parecer: 'nao_revisado', resumo: 'Revisão por IA indisponível. Fazer revisão manual.', inconsistencias: [], notas_planta: [], perguntas_ao_cliente: [], origem: 'falha_ia' };
  }
  const inconsistencias = lista(out.inconsistencias).map((i) => ({
    item: i.item || '',
    descricao: i.descricao || '',
    gravidade: GRAVIDADES.includes(norm(i.gravidade)) ? norm(i.gravidade) : 'media',
  }));
  let parecer = PARECERES.includes(norm(out.parecer)) ? norm(out.parecer) : 'aprovado_com_ressalvas';
  // Guardrail: "aprovado" com inconsistência de gravidade alta não é aceito
  if (parecer === 'aprovado' && inconsistencias.some((i) => i.gravidade === 'alta')) parecer = 'aprovado_com_ressalvas';
  return {
    parecer,
    resumo: String(out.resumo || '').trim(),
    inconsistencias,
    notas_planta: lista(out.notas_planta).map(String).slice(0, maxNotas),
    perguntas_ao_cliente: lista(out.perguntas_ao_cliente).map(String),
    origem: 'ia',
  };
}
