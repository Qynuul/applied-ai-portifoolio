// ============================================================================
// FlowSolar · dimensionamento elétrico determinístico (sem IA), versão sanitizada
//
// Entrada: specs do módulo e dos inversores (lidos dos datasheets e validados),
//          quantidade de módulos, tensão/fases do cliente e premissas de engenharia.
// Saída:   arranjo de strings por MPPT, proteções CC/CA, condutores, verificações
//          com gravidade e status (ok | com_alertas | reprovado).
//
// Resultado PRELIMINAR: exige conferência e ART do responsável técnico.
// ============================================================================

export const PREMISSAS_PADRAO = {
  t_celula_min_c: 10,
  t_celula_max_c: 70,
  coef_voc_padrao_pct_c: -0.27,
  coef_vmp_padrao_pct_c: -0.35,
  fator_corrente_cc: 1.25,
  fator_fusivel_min: 1.5,
  fator_disjuntor_ca: 1.25,
  relacao_dc_ac_min: 0.8,
  relacao_dc_ac_max: 1.5,
  secao_min_ca_mm2: 2.5,
};

const DISJUNTORES = [6, 10, 16, 20, 25, 32, 40, 50, 63, 70, 80, 100, 125, 150, 175, 200, 225, 250];
const FUSIVEIS_GPV = [10, 12, 15, 16, 20, 25, 30, 32, 40];
const DPS_CC_UCPV = [500, 600, 800, 1000, 1100, 1200, 1500];
// NBR 5410, cobre, PVC 70 °C, método B1: capacidade (A) com 2 e 3 condutores carregados
const IZ_B1 = {
  2: { 1.5: 17.5, 2.5: 24, 4: 32, 6: 41, 10: 57, 16: 76, 25: 101, 35: 125, 50: 151, 70: 192, 95: 232, 120: 269 },
  3: { 1.5: 15.5, 2.5: 21, 4: 28, 6: 36, 10: 50, 16: 68, 25: 89, 35: 110, 50: 134, 70: 171, 95: 207, 120: 239 },
};

const r = (x, n = 2) => (x == null || !isFinite(x) ? null : Math.round(x * 10 ** n) / 10 ** n);
const proximo = (lista, v) => lista.find((x) => x >= v - 1e-9) ?? null;
const soma = (a) => a.reduce((s, x) => s + x, 0);
// Comparação lexicográfica de notas: menor é melhor
const menor = (a, c) => { for (let i = 0; i < a.length; i++) if (a[i] !== c[i]) return a[i] < c[i]; return false; };

export function secaoCabo(corrente, carregados, minimo) {
  const t = IZ_B1[carregados] || IZ_B1[2];
  const s = Object.keys(t).map(Number).sort((a, c) => a - c).find((x) => x >= minimo && t[x] >= corrente);
  return s ? { secao_mm2: s, iz_a: t[s] } : null;
}
export const secaoPE = (s) => (s == null ? null : s <= 16 ? s : s <= 35 ? 16 : s / 2);

// Distribui `qtd` strings em round-robin nos MPPTs `idxs`, respeitando a capacidade de cada um.
function distribuir(qtd, idxs, caps) {
  const carga = Object.fromEntries(idxs.map((i) => [i, 0]));
  let falta = qtd;
  while (falta > 0) {
    let colocou = false;
    for (const i of idxs) if (falta > 0 && carga[i] < caps[i]) { carga[i]++; falta--; colocou = true; }
    if (!colocou) return null;
  }
  return carga;
}

// Busca exaustiva do melhor arranjo de strings para UM inversor.
// Restrições duras: Voc a frio ≤ tensão CC máx.; Vmp a quente ≥ mínimo do MPPT; entradas e Isc por MPPT.
// Nota (lexicográfica): [strings de tamanhos diferentes, violações leves, carga máx. por MPPT, nº de strings].
export function arranjoString(n, mod, inv, tensoes) {
  const { vocFrio, vmpFrio, vmpQuente } = tensoes;
  const M = inv.num_mppt;
  const entradas = inv.entradas_por_mppt || Array(M).fill(1);
  const imax = inv.corrente_max_entrada_mppt_a || null;
  const iscmax = inv.corrente_curto_max_mppt_a || null;
  const vmaxCC = Math.min(inv.tensao_cc_max_v, mod.tensao_max_sistema_v || Infinity);
  const nMax = Math.floor(vmaxCC / vocFrio);
  const nMin = Math.max(1, Math.ceil(Math.max(inv.mppt_min_v || 0, inv.tensao_partida_v || 0) / vmpQuente));
  const caps = entradas.map((e, i) => Math.min(e, iscmax ? Math.floor(iscmax[i] / mod.isc_a) : e));
  const totalEntradas = soma(caps);
  const limites = { modulos_por_string_min: nMin, modulos_por_string_max: nMax, entradas_utilizaveis: totalEntradas };

  if (n === 0) return { erro: 'Nenhum módulo alocado para este inversor.', limites };
  if (nMin > nMax) return { erro: `Módulo incompatível com o inversor: mínimo ${nMin} e máximo ${nMax} por string.`, limites };

  let melhor = null;
  for (let qs = 1; qs <= totalEntradas; qs++) {
    const L = Math.floor(n / qs); const extra = n % qs;
    if (L < nMin || (extra ? L + 1 : L) > nMax) continue;
    const grupos = extra ? [{ len: L + 1, qtd: extra }, { len: L, qtd: qs - extra }] : [{ len: L, qtd: qs }];
    const todos = [...Array(M).keys()];
    const opcoes = [];
    if (grupos.length === 1) {
      const c = distribuir(grupos[0].qtd, todos, caps);
      if (c) opcoes.push(todos.map((i) => ({ mppt: i, len: grupos[0].len, qtd: c[i] })));
    } else {
      // strings de tamanhos diferentes não podem dividir o mesmo MPPT: testa cada partição dos MPPTs
      for (let mask = 1; mask < (1 << M) - 1; mask++) {
        const A = todos.filter((i) => mask & (1 << i)); const B = todos.filter((i) => !(mask & (1 << i)));
        const ca = distribuir(grupos[0].qtd, A, caps); const cb = distribuir(grupos[1].qtd, B, caps);
        if (ca && cb) opcoes.push([...A.map((i) => ({ mppt: i, len: grupos[0].len, qtd: ca[i] })), ...B.map((i) => ({ mppt: i, len: grupos[1].len, qtd: cb[i] }))]);
      }
    }
    for (const op of opcoes) {
      const usados = op.filter((x) => x.qtd > 0);
      const maxCarga = Math.max(...usados.map((x) => x.qtd));
      const moles = usados.filter((x) => imax && x.qtd * mod.imp_a > imax[x.mppt] + 1e-9).length
        + usados.filter((x) => x.len * vmpFrio > inv.mppt_max_v).length;
      const nota = [extra ? 1 : 0, moles, maxCarga, qs];
      if (!melhor || menor(nota, melhor.nota)) melhor = { nota, op: usados.sort((a, c) => a.mppt - c.mppt), qs };
    }
  }
  if (!melhor) return { erro: `Não foi possível dividir ${n} módulos em strings válidas (${nMin}–${nMax} por string, ${totalEntradas} entradas).`, limites };

  return {
    strings_total: melhor.qs,
    limites,
    mppts: melhor.op.map((x) => ({
      mppt: x.mppt + 1,
      strings: x.qtd,
      modulos_por_string: x.len,
      voc_frio_v: r(x.len * vocFrio, 1),
      vmp_frio_v: r(x.len * vmpFrio, 1),
      vmp_quente_v: r(x.len * vmpQuente, 1),
      isc_total_a: r(x.qtd * mod.isc_a),
      imp_total_a: r(x.qtd * mod.imp_a),
    })),
  };
}

export function dimensionar({ modulo: mod, nModulos, inversores, sistemaTensao = '380/220', fasesCliente = 1, premissas = {} }) {
  const P = { ...PREMISSAS_PADRAO, ...premissas };
  const verificacoes = []; const alertas = []; const premissas_usadas = [];
  const chk = (id, descricao, ok, valor, limite, gravidade = 'alta') => verificacoes.push({ id, descricao, ok, valor, limite, gravidade });

  // Módulo nas temperaturas extremas
  let cv = mod.coef_voc_pct_c;
  if (cv == null) { cv = P.coef_voc_padrao_pct_c; premissas_usadas.push(`Coef. Voc padrão ${cv} %/°C.`); }
  let cvmp = mod.coef_vmp_pct_c ?? mod.coef_pmax_pct_c;
  if (cvmp == null) { cvmp = P.coef_vmp_padrao_pct_c; premissas_usadas.push(`Coef. Vmp padrão ${cvmp} %/°C.`); }
  const tensoes = {
    vocFrio: mod.voc_v * (1 + (cv / 100) * (P.t_celula_min_c - 25)),
    vmpFrio: mod.vmp_v * (1 + (cvmp / 100) * (P.t_celula_min_c - 25)),
    vmpQuente: mod.vmp_v * (1 + (cvmp / 100) * (P.t_celula_max_c - 25)),
  };

  // Divide os módulos entre inversores proporcionalmente à potência CA (maiores restos)
  const pesos = inversores.map((s) => s.potencia_ca_nominal_kw || 1);
  const sp = soma(pesos);
  const base = pesos.map((p) => Math.floor((nModulos * p) / sp));
  let resto = nModulos - soma(base);
  pesos.map((p, i) => ({ i, f: (nModulos * p) / sp - base[i] })).sort((a, c) => c.f - a.f)
    .forEach(({ i }) => { if (resto > 0) { base[i]++; resto--; } });

  let somaCorrenteCA = 0;
  const resultado = inversores.map((s, idx) => {
    const id = `INV${idx + 1}`;
    const n = base[idx];
    const pDC = (n * mod.pmax_w) / 1000;
    const inv = { id, modulos: n, potencia_cc_kwp: r(pDC, 3), relacao_dc_ac: s.potencia_ca_nominal_kw ? r(pDC / s.potencia_ca_nominal_kw) : null };

    const a = arranjoString(n, mod, s, tensoes);
    inv.arranjo = a;
    if (a.erro) chk(`${id}.arranjo`, 'Arranjo de strings', false, a.erro, null);
    else {
      const vmax = Math.min(s.tensao_cc_max_v, mod.tensao_max_sistema_v || Infinity);
      for (const m of a.mppts) {
        chk(`${id}.MPPT${m.mppt}.voc`, `Voc a ${P.t_celula_min_c} °C ≤ tensão CC máx.`, m.voc_frio_v <= vmax, m.voc_frio_v, vmax);
        chk(`${id}.MPPT${m.mppt}.vmp_min`, `Vmp a ${P.t_celula_max_c} °C ≥ mínimo do MPPT`, m.vmp_quente_v >= (s.mppt_min_v || 0), m.vmp_quente_v, s.mppt_min_v);
      }
    }
    if (inv.relacao_dc_ac != null) chk(`${id}.dc_ac`, 'Relação CC/CA na faixa', inv.relacao_dc_ac >= P.relacao_dc_ac_min && inv.relacao_dc_ac <= P.relacao_dc_ac_max, inv.relacao_dc_ac, `${P.relacao_dc_ac_min}–${P.relacao_dc_ac_max}`, 'media');

    // Proteções CC: fusível gPV quando 3+ strings em paralelo (ou corrente reversa acima do fusível série)
    if (a.mppts) {
      const kMax = Math.max(...a.mppts.map((m) => m.strings));
      const vocString = Math.max(...a.mppts.map((m) => m.voc_frio_v));
      const precisaFusivel = kMax >= 3 || (mod.fusivel_max_serie_a != null && (kMax - 1) * P.fator_corrente_cc * mod.isc_a > mod.fusivel_max_serie_a);
      const fusivel = precisaFusivel ? proximo(FUSIVEIS_GPV, P.fator_fusivel_min * mod.isc_a) : null;
      const correnteCabo = P.fator_corrente_cc * mod.isc_a;
      inv.protecao_cc = {
        fusivel_gpv_a: fusivel,
        stringbox_necessaria: precisaFusivel || s.chave_cc_integrada === false,
        dps_cc_ucpv_v: proximo(DPS_CC_UCPV, vocString) ?? Math.ceil(vocString),
        cabo_cc_mm2: correnteCabo <= 30 ? 4 : correnteCabo <= 40 ? 6 : 10,
      };
    }

    // Lado CA
    const fasesInv = s.fases_saida || (s.potencia_ca_nominal_kw > 12 ? 3 : 1);
    const vll = sistemaTensao === '380/220' ? 380 : 220;
    const polos = fasesInv === 3 ? '3P' : sistemaTensao === '220/127' ? '2P' : '1P+N';
    const vCalc = fasesInv === 3 ? Math.sqrt(3) * vll : 220;
    const iCA = s.corrente_saida_max_a || (s.potencia_ca_nominal_kw * 1000) / vCalc;
    const disj = s.disjuntor_recomendado_a || proximo(DISJUNTORES, iCA * P.fator_disjuntor_ca);
    const cabo = disj ? secaoCabo(disj, fasesInv === 3 ? 3 : 2, P.secao_min_ca_mm2) : null;
    somaCorrenteCA += iCA;
    chk(`${id}.fases`, 'Ligação do cliente comporta o inversor', !(fasesInv === 3 && fasesCliente < 3), `${fasesCliente}F/${fasesInv}F`, null);
    chk(`${id}.cabo_ca`, 'Condutor CA com Iz ≥ disjuntor', !!cabo, cabo?.secao_mm2 ?? null, disj);
    inv.protecao_ca = { corrente_saida_a: r(iCA, 1), disjuntor_a: disj, polos, cabo_ca_mm2: cabo?.secao_mm2 ?? null, cabo_pe_mm2: secaoPE(cabo?.secao_mm2) };
    return inv;
  });

  const altas = verificacoes.filter((v) => !v.ok && v.gravidade === 'alta');
  const medias = verificacoes.filter((v) => !v.ok && v.gravidade !== 'alta');
  return {
    status: altas.length ? 'reprovado' : medias.length || alertas.length ? 'com_alertas' : 'ok',
    potencia_cc_kwp: r((nModulos * mod.pmax_w) / 1000, 3),
    tensoes: { voc_frio_v: r(tensoes.vocFrio), vmp_frio_v: r(tensoes.vmpFrio), vmp_quente_v: r(tensoes.vmpQuente) },
    inversores: resultado,
    corrente_ca_total_a: r(somaCorrenteCA, 1),
    verificacoes,
    alertas,
    premissas_usadas,
  };
}
