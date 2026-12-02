// FlowSolar · validação física do que a LLM leu do datasheet (versão sanitizada).
// A IA lê o PDF; o código confere se os números fazem sentido físico antes de
// qualquer cálculo usá-los. "problemas" bloqueia o uso; "avisos" vai para revisão.

const num = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);

// Coeficiente de temperatura em %/°C, aceitando fração/°C e mV/°C (erro comum de leitura).
export function coefPct(v, base) {
  const x = num(v);
  if (x == null) return null;
  if (Math.abs(x) < 0.02) return r4(x * 100);                       // -0.0027 /°C
  if (Math.abs(x) > 2 && base) return r4((x / 1000 / base) * 100);  // -140 mV/°C
  return r4(x);
}

export function validarModulo(m, { potenciaInformada } = {}) {
  const problemas = []; const avisos = [];
  for (const c of ['pmax_w', 'voc_v', 'isc_a', 'vmp_v', 'imp_a']) if (num(m[c]) == null) problemas.push(`Campo ${c} não encontrado.`);
  const s = {
    pmax_w: num(m.pmax_w), voc_v: num(m.voc_v), isc_a: num(m.isc_a), vmp_v: num(m.vmp_v), imp_a: num(m.imp_a),
    coef_voc_pct_c: coefPct(m.coef_voc_pct_c, num(m.voc_v)),
    coef_vmp_pct_c: coefPct(m.coef_vmp_pct_c, num(m.vmp_v)),
    tensao_max_sistema_v: num(m.tensao_max_sistema_v),
    fusivel_max_serie_a: num(m.fusivel_max_serie_a),
  };
  if (s.voc_v && s.vmp_v && !(s.voc_v > s.vmp_v)) problemas.push('Voc deveria ser maior que Vmp.');
  if (s.isc_a && s.imp_a && !(s.isc_a > s.imp_a)) problemas.push('Isc deveria ser maior que Imp.');
  if (s.pmax_w && s.vmp_v && s.imp_a && Math.abs(s.vmp_v * s.imp_a - s.pmax_w) / s.pmax_w > 0.05) problemas.push('Vmp × Imp não bate com Pmax (±5%).');
  if (s.voc_v && (s.voc_v < 20 || s.voc_v > 110)) problemas.push('Voc fora da faixa de um módulo.');
  if (s.coef_voc_pct_c == null) avisos.push('Coef. de Voc ausente: usa premissa padrão.');
  else if (s.coef_voc_pct_c > -0.1 || s.coef_voc_pct_c < -0.6) problemas.push('Coef. de Voc fora do esperado.');
  if (potenciaInformada && s.pmax_w && Math.abs(s.pmax_w - potenciaInformada) / potenciaInformada > 0.01) {
    problemas.push(`Datasheet lido na coluna de ${s.pmax_w} W, mas o projeto usa ${potenciaInformada} W.`);
  }
  return { spec: s, problemas, avisos, valido: problemas.length === 0 };
}

export function validarInversor(i) {
  const problemas = []; const avisos = [];
  let pca = num(i.potencia_ca_nominal_kw);
  if (pca != null && pca > 500) pca = pca / 1000; // veio em W
  const nMppt = num(i.num_mppt);
  const lista = (v) => {
    if (v == null) return null;
    const a = (Array.isArray(v) ? v : [v]).map(num).filter((x) => x != null);
    if (!a.length) return null;
    return a.length === 1 && nMppt > 1 ? Array(nMppt).fill(a[0]) : a;
  };
  const s = {
    potencia_ca_nominal_kw: pca,
    tensao_cc_max_v: num(i.tensao_cc_max_v),
    mppt_min_v: num(i.mppt_min_v),
    mppt_max_v: num(i.mppt_max_v),
    num_mppt: nMppt,
    entradas_por_mppt: lista(i.entradas_por_mppt),
    corrente_max_entrada_mppt_a: lista(i.corrente_max_entrada_mppt_a),
  };
  if (!s.potencia_ca_nominal_kw) problemas.push('Potência CA nominal não encontrada.');
  for (const c of ['tensao_cc_max_v', 'mppt_min_v', 'mppt_max_v', 'num_mppt']) if (s[c] == null) problemas.push(`Campo ${c} não encontrado.`);
  if (!s.entradas_por_mppt && s.num_mppt) { s.entradas_por_mppt = Array(s.num_mppt).fill(1); avisos.push('Entradas por MPPT ausentes: assumida 1.'); }
  if (s.entradas_por_mppt && s.num_mppt && s.entradas_por_mppt.length !== s.num_mppt) problemas.push('Entradas por MPPT não batem com o nº de MPPTs.');
  if (s.mppt_min_v && s.mppt_max_v && s.mppt_min_v >= s.mppt_max_v) problemas.push('Faixa de MPPT invertida.');
  if (s.mppt_max_v && s.tensao_cc_max_v && s.mppt_max_v > s.tensao_cc_max_v) problemas.push('MPPT máx. acima da tensão CC máx.');
  return { spec: s, problemas, avisos, valido: problemas.length === 0 };
}
