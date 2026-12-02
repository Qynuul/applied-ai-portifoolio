// Prompt de extração versionado junto com o eval (a mesma fonte é usada em produção).
// Mudou o prompt → roda o eval → só publica se o gate passar.

export const SISTEMA = [
  'Você extrai dados de documentos brasileiros usados na homologação de sistemas fotovoltaicos junto à distribuidora.',
  'Responda SOMENTE com um objeto JSON válido, sem texto antes ou depois e sem bloco de código.',
  'Use null quando o dado não aparecer ou estiver ilegível. Nunca invente nem deduza.',
  'Copie números exatamente como aparecem, mas sem pontos, traços ou barras em CPF, CNPJ, CEP e códigos da conta.',
  'Na conta de energia, cada código vai no seu campo, pelo rótulo impresso na conta; não troque um pelo outro.',
  'Datas no formato dd/mm/aaaa. Textos em MAIÚSCULAS.',
].join(' ');

export const ESQUEMAS = {
  identidade: '{"tipo_documento":"RG|CNH|OUTRO","nome":"","cpf":"","data_nascimento":"dd/mm/aaaa","legivel":true}',
  conta: '{"titular":"","cpf_cnpj_titular":"","conta_contrato":"","codigo_cliente":"","numero_instalacao":"","endereco":{"logradouro":"","numero":"","complemento":"","bairro":"","cidade":"","uf":"","cep":""},"numero_medidor":"","mes_referencia":"mm/aaaa","debito_em_aberto":"true|false|null","evidencia_debito":"","legivel":true}',
  trt: '{"numero":"","contratante_nome":"","contratante_cpf_cnpj":"","endereco_obra":"","potencia_kwp":0,"legivel":true}',
  datasheet_modulo: '{"fabricante":"","modelos":[""],"potencias_wp":[0],"legivel":true}',
  datasheet_inversor: '{"fabricante":"","modelos":[""],"potencias_kw":[0],"legivel":true}',
  certificado_inversor: '{"fabricante":"","modelos":[""],"orgao":"INMETRO|OUTRO","numero":"","validade":"dd/mm/aaaa","legivel":true}',
  foto_disjuntor: '{"corrente_a":0,"polos":1,"confianca":"ALTA|MEDIA|BAIXA"}',
};

export const instrucao = (tipo) => `Documento: ${tipo}. Devolva exatamente este esquema JSON:\n${ESQUEMAS[tipo]}`;

export function bloco(ext, base64) {
  if (ext === 'PDF') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } };
  const mime = { JPG: 'image/jpeg', JPEG: 'image/jpeg', PNG: 'image/png', WEBP: 'image/webp' }[ext] || 'image/jpeg';
  return { type: 'image', source: { type: 'base64', media_type: mime, data: base64 } };
}
