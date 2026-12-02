// Parser tolerante da resposta da LLM + contabilidade de uso.
// Qualquer falha vira "sem_acesso" (degradação controlada): a tarefa vai para
// revisão humana em vez de gravar dado errado.

export function lerJson(texto) {
  const limpo = String(texto).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const ini = limpo.indexOf('{');
  const fim = limpo.lastIndexOf('}');
  return JSON.parse(ini >= 0 && fim > ini ? limpo.slice(ini, fim + 1) : limpo);
}

export function lerResposta(doc, resposta) {
  if (!resposta || resposta.error || !Array.isArray(resposta.content)) {
    return { ok: false, sem_acesso: { item: doc.caminho, motivo: 'a IA não conseguiu ler o arquivo' } };
  }
  if (resposta.stop_reason === 'refusal' || resposta.stop_reason === 'max_tokens') {
    return { ok: false, sem_acesso: { item: doc.caminho, motivo: `resposta interrompida (${resposta.stop_reason})` } };
  }
  const texto = resposta.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
  let dados;
  try { dados = lerJson(texto); } catch {
    return { ok: false, sem_acesso: { item: doc.caminho, motivo: 'resposta da IA fora do formato esperado' } };
  }
  let tipo = doc.tipo;
  if (tipo === 'desconhecido') { tipo = dados.tipo_identificado || 'outro'; dados = dados.dados || {}; }
  return {
    ok: true,
    extracao: { tipo, caminho: doc.caminho, dados },
    uso: { in: resposta.usage?.input_tokens || 0, out: resposta.usage?.output_tokens || 0 },
  };
}
