#!/usr/bin/env node
// =====================================================================
// Eval harness do Agente Documental
//
//   node evals/run-eval.mjs                       → extração ao vivo (golden set + API)
//   node evals/run-eval.mjs --replay <jsonl>      → reavalia respostas gravadas (sem custo)
//   node evals/run-eval.mjs --routing             → eval determinístico de decisão (rules engine)
//
// Métricas de extração (por campo, após normalização):
//   field_accuracy     acertos / campos com gabarito
//   hallucination_rate campo preenchido quando o gabarito é null   ← a métrica que mais importa
//   omission_rate      campo null quando o gabarito tem valor
//   json_valid_rate    respostas parseáveis no esquema
//   p50/p95 latência, tokens e custo por documento
// Saída: relatório no stdout + evals/results/<timestamp>.json.
// Exit code 1 se algum limiar (THRESHOLDS) for violado → serve de gate de CI.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lerResposta } from '../src/parse-llm.js';
import { analisar } from '../src/rules-engine.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const MODEL = process.env.EVAL_MODEL || 'claude-sonnet-5-5'; // modelo em produção
const PRICE = { in: Number(process.env.PRICE_IN || 2), out: Number(process.env.PRICE_OUT || 10) }; // US$/MTok
const THRESHOLDS = { field_accuracy: 0.95, hallucination_rate: 0.01, json_valid_rate: 0.99, routing_accuracy: 1.0 };

const args = process.argv.slice(2);
const readJsonl = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const norm = (v) => (v === null || v === undefined || v === '' ? null
  : String(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
const pct = (a, b) => (b ? a / b : 0);
const quantil = (xs, q) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

// Achata objetos aninhados (endereco.cep) e compara listas como conjuntos.
function achatar(obj, prefixo = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const chave = prefixo ? `${prefixo}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) achatar(v, chave, out);
    else out[chave] = v;
  }
  return out;
}
function igual(previsto, esperado) {
  if (Array.isArray(esperado)) {
    const a = new Set((previsto || []).map(norm)); const b = new Set(esperado.map(norm));
    return a.size === b.size && [...b].every((x) => a.has(x));
  }
  return norm(previsto) === norm(esperado);
}

// ---------------------------------------------------------------- extração
async function chamarModelo(caso) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic();
  const { SISTEMA, instrucao, bloco } = await import('./prompt.mjs');
  const buf = fs.readFileSync(path.resolve(DIR, 'golden', caso.arquivo));
  const ext = path.extname(caso.arquivo).slice(1).toUpperCase();
  const t0 = Date.now();
  const resposta = await client.messages.create({
    model: MODEL,
    max_tokens: 1500,
    system: SISTEMA,
    messages: [{ role: 'user', content: [bloco(ext, buf.toString('base64')), { type: 'text', text: instrucao(caso.tipo) }] }],
  });
  return { resposta, latency_ms: Date.now() - t0 };
}

async function evalExtracao(casos, replay) {
  const tot = { campos: 0, acertos: 0, alucinacoes: 0, nulos_gabarito: 0, omissoes: 0, nao_nulos_gabarito: 0, json_ok: 0, docs: 0, tin: 0, tout: 0 };
  const lat = []; const porTipo = {}; const erros = [];

  for (const caso of casos) {
    const { resposta, latency_ms } = replay ? caso : await chamarModelo(caso);
    tot.docs++; if (latency_ms) lat.push(latency_ms);
    const r = lerResposta({ tipo: caso.tipo, caminho: caso.id }, resposta);
    const t = (porTipo[caso.tipo] ||= { campos: 0, acertos: 0, alucinacoes: 0 });
    if (!r.ok) { erros.push({ id: caso.id, motivo: r.sem_acesso.motivo }); continue; }
    tot.json_ok++; tot.tin += r.uso.in; tot.tout += r.uso.out;

    const prev = achatar(r.extracao.dados); const esp = achatar(caso.esperado);
    for (const [campo, valorEsp] of Object.entries(esp)) {
      if (campo === 'legivel' || campo.startsWith('evidencia')) continue; // campos livres não pontuam
      tot.campos++; t.campos++;
      const vp = prev[campo];
      if (valorEsp === null) {
        tot.nulos_gabarito++;
        if (norm(vp) !== null && !(Array.isArray(vp) && !vp.length)) { tot.alucinacoes++; t.alucinacoes++; erros.push({ id: caso.id, campo, tipo: 'alucinacao', previsto: vp }); continue; }
      } else {
        tot.nao_nulos_gabarito++;
        if (norm(vp) === null) { tot.omissoes++; erros.push({ id: caso.id, campo, tipo: 'omissao' }); continue; }
      }
      if (igual(vp, valorEsp)) { tot.acertos++; t.acertos++; } else erros.push({ id: caso.id, campo, tipo: 'divergente', previsto: vp, esperado: valorEsp });
    }
  }
  return {
    docs: tot.docs,
    json_valid_rate: pct(tot.json_ok, tot.docs),
    field_accuracy: pct(tot.acertos, tot.campos),
    hallucination_rate: pct(tot.alucinacoes, tot.nulos_gabarito),
    omission_rate: pct(tot.omissoes, tot.nao_nulos_gabarito),
    latency_ms: { p50: quantil(lat, 0.5), p95: quantil(lat, 0.95) },
    tokens_por_doc: { in: Math.round(tot.tin / Math.max(1, tot.json_ok)), out: Math.round(tot.tout / Math.max(1, tot.json_ok)) },
    custo_usd_por_doc: (tot.tin * PRICE.in + tot.tout * PRICE.out) / 1e6 / Math.max(1, tot.json_ok),
    por_tipo: Object.fromEntries(Object.entries(porTipo).map(([k, v]) => [k, { field_accuracy: pct(v.acertos, v.campos), alucinacoes: v.alucinacoes }])),
    erros,
  };
}

// ---------------------------------------------------------------- decisão
function evalRoteamento(casos) {
  const erros = [];
  let ok = 0;
  for (const c of casos) {
    const r = analisar(c.entrada);
    if (r.destino === c.destino_esperado) ok++;
    else erros.push({ id: c.id, esperado: c.destino_esperado, obtido: r.destino });
  }
  return { casos: casos.length, routing_accuracy: pct(ok, casos.length), erros };
}

// ---------------------------------------------------------------- main
const resultado = { quando: new Date().toISOString(), modelo: MODEL };
const falhas = [];

if (args.includes('--routing')) {
  resultado.roteamento = evalRoteamento(readJsonl(path.join(DIR, 'golden', 'routing-cases.jsonl')));
  if (resultado.roteamento.routing_accuracy < THRESHOLDS.routing_accuracy) falhas.push('routing_accuracy');
} else {
  const iReplay = args.indexOf('--replay');
  const replay = iReplay >= 0;
  const arquivo = replay ? args[iReplay + 1] : (process.env.GOLDEN || path.join(DIR, 'golden', 'extraction.jsonl'));
  const r = await evalExtracao(readJsonl(arquivo), replay);
  resultado.extracao = r;
  if (r.field_accuracy < THRESHOLDS.field_accuracy) falhas.push('field_accuracy');
  if (r.hallucination_rate > THRESHOLDS.hallucination_rate) falhas.push('hallucination_rate');
  if (r.json_valid_rate < THRESHOLDS.json_valid_rate) falhas.push('json_valid_rate');
}

const { erros: e1, ...resumoExt } = resultado.extracao || {};
const { erros: e2, ...resumoRot } = resultado.roteamento || {};
console.log(JSON.stringify(resultado.extracao ? resumoExt : resumoRot, null, 2));
const erros = e1 || e2 || [];
if (erros.length) console.log(`\n${erros.length} erro(s):`, erros.slice(0, 10));
fs.mkdirSync(path.join(DIR, 'results'), { recursive: true });
fs.writeFileSync(path.join(DIR, 'results', `${resultado.quando.replace(/[:.]/g, '-')}.json`), JSON.stringify(resultado, null, 2));
if (falhas.length) { console.log(`\nGATE REPROVADO: ${falhas.join(', ')}  (limiares: ${JSON.stringify(THRESHOLDS)})`); process.exit(1); }
console.log('\nGATE APROVADO');
