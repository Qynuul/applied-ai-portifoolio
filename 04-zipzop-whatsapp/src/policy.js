// ZipZop · regras de envio (W4) e guardião de qualidade (W5). Funções puras.
import crypto from 'node:crypto';

// ---------------------------------------------------------------- W4
export function normalizarPedido(b = {}) {
  let telefone = String(b.telefone || '').replace(/\D/g, '');
  if (telefone.length === 10 || telefone.length === 11) telefone = `55${telefone}`; // sem DDI: Brasil
  const telefoneOk = /^55\d{10,11}$/.test(telefone);
  const templateOk = typeof b.template === 'string' && b.template.trim() !== '';
  return {
    ok: telefoneOk && templateOk,
    erro: !telefoneOk ? 'Telefone inválido: envie com DDD.' : !templateOk ? 'Informe o template aprovado.' : null,
    telefone,
    template: templateOk ? b.template.trim() : null,
    idioma: b.idioma || 'pt_BR',
    variaveis: Array.isArray(b.variaveis) ? b.variaveis.map(String) : [],
  };
}

// A ordem das checagens é a prioridade: configuração > pausa global > opt-out > aceite > limite diário.
export function decidirEnvio(permissao, pedido) {
  let motivo = null;
  if (permissao.limite_diario == null) motivo = 'Configuração ausente (tabela controle).';
  else if (permissao.pausado) motivo = `Envios pausados pelo Guardião: ${permissao.motivo_pausa || 'qualidade em alerta'}`;
  else if (permissao.opt_out) motivo = 'Contato pediu para sair (opt-out).';
  else if (!permissao.aceite) motivo = 'Contato sem aceite registrado.';
  else if (Number(permissao.enviados_24h) >= Number(permissao.limite_diario)) motivo = 'Limite diário de segurança atingido.';

  const template = { name: pedido.template, language: { code: pedido.idioma } };
  if (pedido.variaveis.length) template.components = [{ type: 'body', parameters: pedido.variaveis.map((t) => ({ type: 'text', text: t })) }];
  return { pode_enviar: motivo === null, motivo, http: motivo ? 403 : 200, payload: { messaging_product: 'whatsapp', to: pedido.telefone, type: 'template', template } };
}

// ---------------------------------------------------------------- W5
export const LIMITES = { falhas: 0.05, optout: 0.02, amostraMinima: 20 };

export function avaliarRisco({ quality_rating, enviados, falhas, optouts, ja_pausado }, L = LIMITES) {
  const e = Number(enviados) || 0; const f = Number(falhas) || 0; const o = Number(optouts) || 0;
  const motivos = [];
  if (['YELLOW', 'RED'].includes(quality_rating)) motivos.push(`Qualidade do número na Meta: ${quality_rating}`);
  if (e >= L.amostraMinima && f / e > L.falhas) motivos.push(`Falhas em ${Math.round((f / e) * 100)}% dos envios`);
  if (e >= L.amostraMinima && o / e > L.optout) motivos.push(`${o} pedidos de saída em ${e} envios`);
  return { pausar: motivos.length > 0 && !ja_pausado, motivo: motivos.join(' · ') || null };
}

// ---------------------------------------------------------------- lacuna conhecida
// Validação de X-Hub-Signature-256 (HMAC-SHA256 do corpo bruto com o App Secret).
// NÃO está no workflow ainda (o W1 só valida o verify token do GET). Implementada aqui
// como próximo passo antes do go-live.
export function assinaturaValida(corpoBruto, cabecalho, appSecret) {
  if (!cabecalho || !cabecalho.startsWith('sha256=') || !appSecret) return false;
  const esperado = crypto.createHmac('sha256', appSecret).update(corpoBruto).digest('hex');
  const recebido = cabecalho.slice(7);
  if (recebido.length !== esperado.length) return false;
  return crypto.timingSafeEqual(Buffer.from(recebido, 'hex'), Buffer.from(esperado, 'hex'));
}
