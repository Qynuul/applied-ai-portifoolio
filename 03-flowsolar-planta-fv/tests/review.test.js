import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consolidarRevisao } from '../src/review.js';

test('resposta válida é normalizada', () => {
  const r = consolidarRevisao('```json\n{"parecer":"Aprovado com ressalvas","resumo":"ok","inconsistencias":[{"item":"DPS","descricao":"x","gravidade":"Média"}]}\n```');
  assert.equal(r.parecer, 'aprovado_com_ressalvas');
  assert.equal(r.inconsistencias[0].gravidade, 'media');
  assert.equal(r.origem, 'ia');
});

test('falha da IA não trava o fluxo: vira nao_revisado', () => {
  for (const v of [null, '', 'desculpe, não consigo', '{"parecer":']) {
    assert.equal(consolidarRevisao(v).parecer, 'nao_revisado');
  }
});

test('parecer desconhecido vira aprovado_com_ressalvas (nunca aprovado por padrão)', () => {
  assert.equal(consolidarRevisao({ parecer: 'talvez' }).parecer, 'aprovado_com_ressalvas');
});

test('"aprovado" com inconsistência alta é rebaixado', () => {
  const r = consolidarRevisao({ parecer: 'aprovado', inconsistencias: [{ item: 'Voc', gravidade: 'alta' }] });
  assert.equal(r.parecer, 'aprovado_com_ressalvas');
});

test('notas da prancha limitadas a 8', () => {
  const r = consolidarRevisao({ parecer: 'aprovado', notas_planta: Array.from({ length: 12 }, (_, i) => `n${i}`) });
  assert.equal(r.notas_planta.length, 8);
});
