// node --test   (sem dependências)
// Todos os dados abaixo são SINTÉTICOS (CPF gerado com dígito verificador válido).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Documento, Texto, analisar } from '../src/rules-engine.js';
import { lerJson, lerResposta } from '../src/parse-llm.js';

function gerarCpf(base9) {
  const d = base9.split('').map(Number);
  const dv = (arr) => { const n = arr.length; const s = arr.reduce((a, x, i) => a + x * (n + 1 - i), 0); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  d.push(dv(d)); d.push(dv(d));
  return d.join('');
}
const CPF_A = gerarCpf('123456789');
const CPF_B = gerarCpf('987654321');

const CONFIG = {
  documentos_cliente_obrigatorios: ['identidade', 'conta'],
  documentos_tecnicos_obrigatorios: ['trt', 'datasheet_modulo', 'datasheet_inversor', 'certificado_inversor'],
};
const INVENTARIO_COMPLETO = ['identidade', 'conta', 'trt', 'datasheet_modulo', 'datasheet_inversor', 'certificado_inversor']
  .map((tipo) => ({ tipo, caminho: `${tipo}.pdf` }));

const base = (over = {}) => ({
  config: CONFIG,
  campos: { CPF: { valor: '', vazio: true }, DISJUNTOR: { valor: '40', vazio: false } },
  modulos: [{ qtd: 10, wp: 550, modelo: 'MOD-550' }],
  inversores: [{ modelo: 'INV-5K' }],
  inventario: INVENTARIO_COMPLETO,
  extracoes: [
    { tipo: 'identidade', caminho: 'id.pdf', dados: { cpf: CPF_A, data_nascimento: '01/02/1980', legivel: true } },
    { tipo: 'conta', caminho: 'conta.pdf', dados: { cpf_cnpj_titular: CPF_A, debito_em_aberto: false, legivel: true } },
    { tipo: 'datasheet_modulo', caminho: 'ds_mod.pdf', dados: { modelos: ['MOD-550', 'MOD-560'], potencias_wp: [550, 560], legivel: true } },
    { tipo: 'datasheet_inversor', caminho: 'ds_inv.pdf', dados: { modelos: ['INV-5K', 'INV-6K'], legivel: true } },
    { tipo: 'certificado_inversor', caminho: 'cert.pdf', dados: { modelos: ['INV-5K'], legivel: true } },
  ],
  ...over,
});

describe('validadores', () => {
  test('CPF válido / inválido / repetido', () => {
    assert.ok(Documento.cpfValido(CPF_A));
    assert.ok(!Documento.cpfValido('12345678900'));
    assert.ok(!Documento.cpfValido('11111111111'));
    assert.ok(!Documento.cpfValido('123'));
  });
  test('CNPJ com dígito verificador', () => {
    assert.ok(Documento.cnpjValido('11.222.333/0001-81'));
    assert.ok(!Documento.cnpjValido('11.222.333/0001-80'));
  });
  test('data real (rejeita 31/02 e formato errado)', () => {
    assert.ok(Documento.dataValida('29/02/2024'));
    assert.ok(!Documento.dataValida('31/02/2024'));
    assert.ok(!Documento.dataValida('2024-02-01'));
  });
  test('normalização de nomes com acento e caixa', () => {
    assert.equal(Texto.norm('  José  da Conceição '), 'JOSE DA CONCEICAO');
    assert.ok(Texto.mesmoNome('JOSE DA SILVA', 'José da Silva Junior'));
  });
});

describe('roteamento (prioridade das filas)', () => {
  test('caminho feliz → EM_ANDAMENTO e preenche CPF + potência', () => {
    const r = analisar(base());
    assert.equal(r.destino, 'EM_ANDAMENTO');
    assert.equal(r.novos_valores.CPF, CPF_A);
    assert.equal(r.novos_valores.POTENCIA, '5.5');
  });
  test('falta documento do cliente → AGUARDANDO_CLIENTE (mesmo com débito)', () => {
    const e = base({ inventario: INVENTARIO_COMPLETO.filter((d) => d.tipo !== 'identidade') });
    e.extracoes = e.extracoes.filter((x) => x.tipo !== 'identidade');
    e.extracoes[0].dados.debito_em_aberto = true;
    assert.equal(analisar(e).destino, 'AGUARDANDO_CLIENTE');
  });
  test('só débito → QUITACAO_DEBITOS', () => {
    const e = base();
    e.extracoes[1].dados.debito_em_aberto = true;
    assert.equal(analisar(e).destino, 'QUITACAO_DEBITOS');
  });
  test('falta TRT → ANALISE_TECNICA', () => {
    const e = base({ inventario: INVENTARIO_COMPLETO.filter((d) => d.tipo !== 'trt') });
    assert.equal(analisar(e).destino, 'ANALISE_TECNICA');
  });
  test('falha de sistema (download) → ANALISE_TECNICA, não culpa o cliente', () => {
    const e = base({ sem_acesso: [{ item: 'id.pdf', motivo: 'HTTP 503' }] });
    assert.equal(analisar(e).destino, 'ANALISE_TECNICA');
  });
  test('arquivo em formato não suportado → cliente reenviar', () => {
    const e = base({ sem_acesso: [{ item: 'foto.heic', motivo: 'formato .heic não é lido' }] });
    assert.equal(analisar(e).destino, 'AGUARDANDO_CLIENTE');
  });
});

describe('anti-alucinação / segurança de escrita', () => {
  test('dois documentos com CPFs diferentes → conflito, NÃO grava', () => {
    const e = base();
    e.extracoes[0].dados.cpf = CPF_B; // identidade diz B; conta diz A (não usada pois identidade tem CPF válido)
    e.extracoes.push({ tipo: 'identidade', caminho: 'id2.pdf', dados: { cpf: CPF_A, legivel: true } });
    const r = analisar(e);
    assert.equal(r.novos_valores.CPF, undefined);
    assert.ok(r.conflitos.some((c) => c.campo === 'CPF'));
    assert.equal(r.destino, 'AGUARDANDO_CLIENTE');
  });
  test('CPF com DV inválido lido pela IA é descartado', () => {
    const e = base();
    e.extracoes[0].dados.cpf = '12345678900';
    e.extracoes[1].dados.cpf_cnpj_titular = null;
    const r = analisar(e);
    assert.equal(r.novos_valores.CPF, undefined);
    assert.ok(r.faltou.some((f) => f.item === 'CPF legível'));
  });
  test('leitura de foto com confiança MEDIA não sobrescreve campo', () => {
    const e = base();
    e.extracoes.push({ tipo: 'foto_disjuntor', caminho: 'disj.jpg', dados: { corrente_a: 63, confianca: 'MEDIA' } });
    assert.equal(analisar(e).novos_valores.DISJUNTOR, undefined);
  });
  test('leitura de foto com confiança ALTA corrige campo', () => {
    const e = base();
    e.extracoes.push({ tipo: 'foto_disjuntor', caminho: 'disj.jpg', dados: { corrente_a: 63, confianca: 'ALTA' } });
    assert.equal(analisar(e).novos_valores.DISJUNTOR, '63');
  });
  test('documento marcado ilegível vira pendência', () => {
    const e = base();
    e.extracoes[0].dados.legivel = false;
    assert.ok(analisar(e).faltou.some((f) => /identidade legível/.test(f.item)));
  });
});

describe('conferência de equipamentos', () => {
  test('modelo fora do datasheet → conflito de equipamento', () => {
    const r = analisar(base({ modulos: [{ qtd: 10, wp: 550, modelo: 'OUTRO-999' }] }));
    assert.equal(r.destino, 'ANALISE_TECNICA');
  });
  test('potência não listada no datasheet → conflito', () => {
    const r = analisar(base({ modulos: [{ qtd: 10, wp: 600, modelo: 'MOD-550' }] }));
    assert.ok(r.conflitos.some((c) => /Potência/.test(c.campo)));
  });
  test('inversor sem certificado → conflito', () => {
    const r = analisar(base({ inversores: [{ modelo: 'INV-6K' }] }));
    assert.ok(r.conflitos.some((c) => /Certificado/.test(c.campo)));
  });
});

describe('parser da resposta da LLM', () => {
  test('aceita JSON cercado por ```json', () => {
    assert.deepEqual(lerJson('```json\n{"a":1}\n```'), { a: 1 });
  });
  test('aceita texto antes/depois do objeto', () => {
    assert.deepEqual(lerJson('Aqui está: {"a":1} fim'), { a: 1 });
  });
  test('JSON quebrado → sem_acesso (não lança)', () => {
    const r = lerResposta({ tipo: 'conta', caminho: 'c.pdf' }, { content: [{ type: 'text', text: '{"a":' }] });
    assert.equal(r.ok, false);
    assert.match(r.sem_acesso.motivo, /formato/);
  });
  test('stop_reason max_tokens → sem_acesso', () => {
    const r = lerResposta({ tipo: 'conta', caminho: 'c.pdf' }, { stop_reason: 'max_tokens', content: [{ type: 'text', text: '{}' }] });
    assert.equal(r.ok, false);
  });
  test('tipo desconhecido é reclassificado pela IA', () => {
    const r = lerResposta({ tipo: 'desconhecido', caminho: 'x.pdf' }, {
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: '{"tipo_identificado":"conta","dados":{"legivel":true}}' }],
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    assert.equal(r.extracao.tipo, 'conta');
    assert.deepEqual(r.uso, { in: 10, out: 5 });
  });
});
