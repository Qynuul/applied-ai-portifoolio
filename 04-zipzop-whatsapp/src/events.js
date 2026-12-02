// ZipZop · W1: payload do webhook da Meta → eventos simples (um por mensagem ou status).
// Classificação de intenção é por regra (palavra-chave e botão). Sem LLM nesta etapa.

export const PALAVRAS_SAIR = ['SAIR', 'PARAR', 'STOP', 'CANCELAR', 'DESCADASTRAR'];

export function extrairEventos(body, agora = () => new Date()) {
  const saida = [];
  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      const nomes = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name || null]));

      for (const s of v.statuses || []) {
        saida.push({ tipo: 'status', intent: 'status', wa_message_id: s.id, telefone: s.recipient_id, status: s.status, erro: s.errors?.[0]?.title || null });
      }

      for (const m of v.messages || []) {
        let texto = ''; let botao = null;
        if (m.type === 'text') texto = m.text?.body || '';
        else if (m.type === 'interactive') {
          botao = m.interactive?.button_reply?.id || m.interactive?.list_reply?.id || null;
          texto = m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '';
        } else if (m.type === 'button') { botao = m.button?.payload || null; texto = m.button?.text || ''; }
        else texto = `[${m.type}]`;

        const palavra = texto.trim().toUpperCase();
        let intent = 'conversa';
        if (PALAVRAS_SAIR.includes(palavra) || botao === 'sair') intent = 'optout';
        else if (botao === 'aceite_sim') intent = 'aceite_sim';
        else if (botao === 'aceite_nao') intent = 'aceite_nao';

        saida.push({
          tipo: 'mensagem', intent, wa_message_id: m.id, telefone: m.from, nome: nomes[m.from] || null,
          tipo_msg: m.type, texto, botao,
          origem: m.referral ? 'anuncio' : 'organico',
          recebido_em: m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : agora().toISOString(),
        });
      }
    }
  }
  return saida;
}
