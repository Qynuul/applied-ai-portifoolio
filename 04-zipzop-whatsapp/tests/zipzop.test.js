import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { extrairEventos } from '../src/events.js';
import { normalizarPedido, decidirEnvio, avaliarRisco, assinaturaValida } from '../src/policy.js';

const payload = (value) => ({ entry: [{ changes: [{ value }] }] });

describe('W1 · extração de eventos do webhook', () => {
  test('texto "sair" (qualquer caixa) é opt-out', () => {
    const [e] = extrairEventos(payload({ messages: [{ id: 'm1', from: '5571900000000', type: 'text', text: { body: '  Sair ' }, timestamp: '1700000000' }] }));
    assert.equal(e.intent, 'optout');
  });
  test('botões de aceite e recusa', () => {
    const ev = extrairEventos(payload({ messages: [
      { id: 'a', from: '1', type: 'interactive', interactive: { button_reply: { id: 'aceite_sim', title: 'Sim' } } },
      { id: 'b', from: '2', type: 'interactive', interactive: { button_reply: { id: 'aceite_nao', title: 'Agora não' } } },
    ] }));
    assert.deepEqual(ev.map((e) => e.intent), ['aceite_sim', 'aceite_nao']);
  });
  test('"sair" no meio de uma frase NÃO é opt-out (evita falso positivo)', () => {
    const [e] = extrairEventos(payload({ messages: [{ id: 'm', from: '1', type: 'text', text: { body: 'quero sair com a instalação semana que vem' } }] }));
    assert.equal(e.intent, 'conversa');
  });
  test('status de envio e origem por anúncio', () => {
    const ev = extrairEventos(payload({
      statuses: [{ id: 's1', recipient_id: '1', status: 'failed', errors: [{ title: 'Re-engagement message' }] }],
      messages: [{ id: 'm', from: '1', type: 'image', referral: { source_id: 'ad' } }],
      contacts: [{ wa_id: '1', profile: { name: 'Fulano' } }],
    }));
    assert.equal(ev[0].erro, 'Re-engagement message');
    assert.equal(ev[1].origem, 'anuncio');
    assert.equal(ev[1].texto, '[image]');
    assert.equal(ev[1].nome, 'Fulano');
  });
  test('payload vazio ou malformado não quebra', () => {
    assert.deepEqual(extrairEventos({}), []);
    assert.deepEqual(extrairEventos(null), []);
  });
});

describe('W4 · só envia com aceite', () => {
  const pedido = normalizarPedido({ telefone: '(71) 99999-0000', template: 'novidades', variaveis: ['Ana'] });
  const base = { aceite: true, opt_out: false, pausado: false, limite_diario: 100, enviados_24h: 3 };

  test('telefone sem DDI ganha 55; template obrigatório', () => {
    assert.equal(pedido.telefone, '5571999990000');
    assert.equal(normalizarPedido({ telefone: '71999990000' }).ok, false);
    assert.equal(normalizarPedido({ telefone: '123', template: 'x' }).ok, false);
  });
  test('caminho feliz monta payload de template com variáveis', () => {
    const d = decidirEnvio(base, pedido);
    assert.equal(d.pode_enviar, true);
    assert.deepEqual(d.payload.template.components[0].parameters, [{ type: 'text', text: 'Ana' }]);
  });
  test('sem aceite, opt-out, pausa e limite → 403 com motivo', () => {
    assert.match(decidirEnvio({ ...base, aceite: false }, pedido).motivo, /sem aceite/);
    assert.match(decidirEnvio({ ...base, opt_out: true }, pedido).motivo, /opt-out/);
    assert.match(decidirEnvio({ ...base, pausado: true, motivo_pausa: 'RED' }, pedido).motivo, /Guardião: RED/);
    assert.match(decidirEnvio({ ...base, enviados_24h: 100 }, pedido).motivo, /Limite diário/);
    assert.equal(decidirEnvio({ ...base, aceite: false }, pedido).http, 403);
  });
  test('prioridade: pausa global vence aceite e opt-out', () => {
    assert.match(decidirEnvio({ ...base, pausado: true, opt_out: true }, pedido).motivo, /pausados/);
  });
  test('opt-out vence aceite antigo', () => {
    assert.match(decidirEnvio({ ...base, aceite: true, opt_out: true }, pedido).motivo, /opt-out/);
  });
});

describe('W5 · guardião de qualidade', () => {
  test('qualidade YELLOW/RED pausa', () => {
    assert.equal(avaliarRisco({ quality_rating: 'YELLOW', enviados: 0 }).pausar, true);
  });
  test('taxas só contam com amostra mínima', () => {
    assert.equal(avaliarRisco({ quality_rating: 'GREEN', enviados: 10, falhas: 5 }).pausar, false);
    assert.equal(avaliarRisco({ quality_rating: 'GREEN', enviados: 100, falhas: 6 }).pausar, true);
    assert.equal(avaliarRisco({ quality_rating: 'GREEN', enviados: 100, optouts: 3 }).pausar, true);
  });
  test('já pausado não pausa de novo (sem alerta duplicado)', () => {
    assert.equal(avaliarRisco({ quality_rating: 'RED', ja_pausado: true }).pausar, false);
  });
});

describe('assinatura do webhook (lacuna a fechar antes do go-live)', () => {
  const secret = 'segredo-de-teste';
  const corpo = '{"entry":[]}';
  const sig = `sha256=${crypto.createHmac('sha256', secret).update(corpo).digest('hex')}`;
  test('aceita assinatura correta e recusa adulterada ou ausente', () => {
    assert.equal(assinaturaValida(corpo, sig, secret), true);
    assert.equal(assinaturaValida(corpo + ' ', sig, secret), false);
    assert.equal(assinaturaValida(corpo, undefined, secret), false);
    assert.equal(assinaturaValida(corpo, 'sha256=abc', secret), false);
  });
});
