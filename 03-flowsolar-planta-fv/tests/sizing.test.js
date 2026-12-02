// node --test   — equipamentos fictícios com valores típicos de mercado (não são modelos reais)
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { dimensionar, arranjoString, secaoCabo, secaoPE } from '../src/sizing.js';
import { validarModulo, validarInversor, coefPct } from '../src/datasheet_validation.js';

const MOD = { pmax_w: 550, voc_v: 49.6, vmp_v: 41.9, isc_a: 14.0, imp_a: 13.13, coef_voc_pct_c: -0.27, coef_vmp_pct_c: -0.35, tensao_max_sistema_v: 1500, fusivel_max_serie_a: 25 };
const INV5K = { potencia_ca_nominal_kw: 5, tensao_cc_max_v: 600, mppt_min_v: 80, mppt_max_v: 550, tensao_partida_v: 100, num_mppt: 2, entradas_por_mppt: [1, 1], corrente_max_entrada_mppt_a: [16, 16], corrente_curto_max_mppt_a: [20, 20], fases_saida: 1, corrente_saida_max_a: 22.7 };
const INV15K = { potencia_ca_nominal_kw: 15, tensao_cc_max_v: 1100, mppt_min_v: 180, mppt_max_v: 1000, tensao_partida_v: 200, num_mppt: 2, entradas_por_mppt: [2, 2], corrente_max_entrada_mppt_a: [32, 32], corrente_curto_max_mppt_a: [40, 40], fases_saida: 3, corrente_saida_max_a: 25 };

describe('física do módulo', () => {
  test('Voc sobe no frio e Vmp cai no calor', () => {
    const d = dimensionar({ modulo: MOD, nModulos: 10, inversores: [INV5K] });
    assert.ok(d.tensoes.voc_frio_v > MOD.voc_v);
    assert.ok(d.tensoes.vmp_quente_v < MOD.vmp_v);
    assert.equal(d.tensoes.voc_frio_v, 51.61); // 49.6 × (1 − 0.0027 × (10 − 25))
  });
});

describe('arranjo de strings', () => {
  test('10 módulos cabem numa string só → prefere menos strings (menos cabo e conectores)', () => {
    const d = dimensionar({ modulo: MOD, nModulos: 10, inversores: [INV5K] });
    const a = d.inversores[0].arranjo;
    assert.equal(a.strings_total, 1);
    assert.deepEqual(a.mppts.map((m) => [m.mppt, m.strings, m.modulos_por_string]), [[1, 1, 10]]);
    assert.equal(d.status, 'ok');
  });
  test('nenhuma string passa da tensão CC máxima a frio', () => {
    for (const n of [6, 9, 11, 14, 20]) {
      const d = dimensionar({ modulo: MOD, nModulos: n, inversores: [INV5K] });
      const a = d.inversores[0].arranjo;
      if (a.erro) continue;
      for (const m of a.mppts) assert.ok(m.voc_frio_v <= 600, `n=${n} voc=${m.voc_frio_v}`);
    }
  });
  test('13 módulos (acima de 11 por string) → 7 + 6, em MPPTs diferentes', () => {
    const a = dimensionar({ modulo: MOD, nModulos: 13, inversores: [INV5K] }).inversores[0].arranjo;
    assert.equal(a.limites.modulos_por_string_max, 11); // floor(600 V / 51,61 V)
    const lens = a.mppts.map((m) => m.modulos_por_string).sort();
    assert.deepEqual(lens, [6, 7]);
    assert.equal(new Set(a.mppts.map((m) => m.mppt)).size, a.mppts.length);
  });
  test('módulos demais para as entradas → erro explícito, não arranjo inválido', () => {
    const d = dimensionar({ modulo: MOD, nModulos: 40, inversores: [INV5K] });
    assert.match(d.inversores[0].arranjo.erro, /Não foi possível/);
    assert.equal(d.status, 'reprovado');
  });
  test('módulo incompatível (string mínima > máxima) é detectado', () => {
    const a = arranjoString(4, MOD, { ...INV5K, mppt_min_v: 500, tensao_cc_max_v: 520 }, { vocFrio: 51.6, vmpFrio: 44, vmpQuente: 38.6 });
    assert.match(a.erro, /incompatível/);
  });
});

describe('proteções', () => {
  test('3+ strings em paralelo exigem fusível gPV ≥ 1,5 × Isc', () => {
    const d = dimensionar({ modulo: MOD, nModulos: 60, inversores: [INV15K], sistemaTensao: '380/220', fasesCliente: 3 });
    const inv = d.inversores[0];
    if (inv.arranjo.mppts.some((m) => m.strings >= 3)) {
      assert.ok(inv.protecao_cc.fusivel_gpv_a >= 21);
      assert.equal(inv.protecao_cc.stringbox_necessaria, true);
    }
  });
  test('disjuntor CA ≥ 1,25 × corrente de saída, com cabo de Iz ≥ disjuntor', () => {
    const d = dimensionar({ modulo: MOD, nModulos: 10, inversores: [INV5K] });
    const ca = d.inversores[0].protecao_ca;
    assert.equal(ca.disjuntor_a, 32); // 22,7 × 1,25 = 28,4 → 32 A
    assert.ok(secaoCabo(ca.disjuntor_a, 2, 2.5).iz_a >= ca.disjuntor_a);
    assert.equal(ca.cabo_ca_mm2, 4);
  });
  test('inversor trifásico em cliente monofásico reprova', () => {
    const d = dimensionar({ modulo: MOD, nModulos: 30, inversores: [INV15K], fasesCliente: 1 });
    assert.equal(d.status, 'reprovado');
    assert.ok(d.verificacoes.some((v) => v.id.endsWith('.fases') && !v.ok));
  });
  test('condutor de proteção pela NBR 5410', () => {
    assert.equal(secaoPE(10), 10);
    assert.equal(secaoPE(25), 16);
    assert.equal(secaoPE(70), 35);
  });
});

describe('vários inversores', () => {
  test('módulos divididos pela potência CA (maiores restos)', () => {
    const d = dimensionar({ modulo: MOD, nModulos: 41, inversores: [INV5K, INV15K], fasesCliente: 3 });
    assert.deepEqual(d.inversores.map((i) => i.modulos), [10, 31]);
  });
});

describe('validação física do datasheet lido pela IA', () => {
  test('módulo coerente passa', () => {
    assert.equal(validarModulo(MOD).valido, true);
  });
  test('Vmp × Imp incoerente com Pmax é bloqueado', () => {
    assert.equal(validarModulo({ ...MOD, imp_a: 9 }).valido, false);
  });
  test('IA leu a coluna errada (potência diferente do projeto)', () => {
    const v = validarModulo(MOD, { potenciaInformada: 600 });
    assert.ok(v.problemas.some((p) => /coluna/.test(p)));
  });
  test('coeficiente em fração ou mV/°C é convertido para %/°C', () => {
    assert.equal(coefPct(-0.0027), -0.27);
    assert.equal(coefPct(-134, 49.6), -0.2702);
    assert.equal(coefPct(-0.29), -0.29);
  });
  test('inversor com potência em W é normalizado; MPPT invertido é bloqueado', () => {
    assert.equal(validarInversor({ ...INV5K, potencia_ca_nominal_kw: 5000 }).spec.potencia_ca_nominal_kw, 5);
    assert.equal(validarInversor({ ...INV5K, mppt_min_v: 600, mppt_max_v: 80 }).valido, false);
  });
});
