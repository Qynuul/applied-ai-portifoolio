// =====================================================================
// Motor de regras determinístico do Agente Documental (versão sanitizada)
//
// Recebe: campos atuais da tarefa + inventário de arquivos + extrações da LLM.
// Devolve: correções/preenchimentos, pendências categorizadas e o destino
// (fila) da tarefa. Sem I/O: 100% testável e reproduzível.
//
// Princípio de projeto: a LLM só EXTRAI; quem DECIDE é código.
// =====================================================================

export class Texto {
  static norm(s) {
    return (s ?? '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  static digitos(s) { return (s ?? '').toString().replace(/\D/g, ''); }
  static compacto(s) { return Texto.norm(s).replace(/ /g, ''); }
  static mesmoNome(a, b) {
    const x = Texto.norm(a); const y = Texto.norm(b);
    return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
  }
}

export class Documento {
  static cpfValido(v) {
    const c = Texto.digitos(v);
    if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
    const dv = (n) => {
      let s = 0;
      for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
      const r = (s * 10) % 11;
      return r === 10 ? 0 : r;
    };
    return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
  }

  static cnpjValido(v) {
    const c = Texto.digitos(v);
    if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
    const calc = (n) => {
      const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
      const s = pesos.reduce((acc, p, i) => acc + Number(c[i]) * p, 0);
      const r = s % 11;
      return r < 2 ? 0 : 11 - r;
    };
    return calc(12) === Number(c[12]) && calc(13) === Number(c[13]);
  }

  static cpfOuCnpjValido(v) { return Documento.cpfValido(v) || Documento.cnpjValido(v); }

  static dataValida(v) {
    const m = (v ?? '').toString().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return false;
    const [, d, mo, a] = m.map(Number);
    const dt = new Date(a, mo - 1, d);
    return dt.getFullYear() === a && dt.getMonth() === mo - 1 && dt.getDate() === d && a > 1900;
  }
}

class Resultado {
  constructor() {
    this.novos_valores = {};
    this.correcoes = [];
    this.preenchidos = [];
    this.faltou = [];
    this.sem_acesso = [];
    this.conflitos = [];
    this.debito = { tem: false, fonte: null };
  }
  definir(chave, atual, novo, fonte) {
    if (atual.vazio) this.preenchidos.push({ campo: chave, valor: novo, fonte });
    else this.correcoes.push({ campo: chave, antes: atual.valor, depois: novo, fonte });
    this.novos_valores[chave] = novo;
  }
  falta(categoria, item) { this.faltou.push({ categoria, item }); }
  conflito(categoria, campo, valores) { this.conflitos.push({ categoria, campo, valores }); }
  categorias() {
    return new Set([...this.faltou, ...this.conflitos, ...this.sem_acesso].map((x) => x.categoria));
  }
}

const CATEGORIA_DE = {
  trt: 'tecnico',
  datasheet_modulo: 'equipamento',
  datasheet_inversor: 'equipamento',
  certificado_inversor: 'equipamento',
};
const categoriaDoTipo = (tipo) => CATEGORIA_DE[tipo] || 'cliente';

export class AnalisadorDocumental {
  constructor(entrada) {
    this.cfg = entrada.config;
    this.campos = entrada.campos || {};
    this.modulos = entrada.modulos || [];
    this.inversores = entrada.inversores || [];
    this.inventario = entrada.inventario || [];
    this.extracoes = entrada.extracoes || [];
    this.r = new Resultado();
    // Falha de formato/tamanho = documento do cliente; o resto = falha de sistema.
    for (const s of entrada.sem_acesso || []) {
      const categoria = /formato|grande/i.test(s.motivo) ? 'cliente' : 'sistema';
      this.r.sem_acesso.push({ ...s, categoria });
    }
  }

  campo(k) { return this.campos[k] || { valor: '', vazio: true }; }
  dados(tipo) { return this.extracoes.filter((x) => x.tipo === tipo && x.dados); }
  tem(tipo) { return this.inventario.some((d) => d.tipo === tipo) || this.extracoes.some((x) => x.tipo === tipo); }

  // Consenso entre fontes: se dois documentos discordam, NÃO escolhe — registra conflito.
  escolher(campo, candidatos) {
    const unicos = [];
    for (const c of candidatos) if (!unicos.some((u) => u.valor === c.valor)) unicos.push(c);
    if (unicos.length > 1) { this.r.conflito('cliente', campo, unicos); return null; }
    return unicos[0] || null;
  }

  executar() {
    this.verificarObrigatorios();
    this.verificarLegibilidade();
    this.regraCpf();
    this.regraDataNascimento();
    this.regraDisjuntor();
    this.regraEquipamentos();
    this.regraPotencia();
    this.verificarDebito();
    return this.r;
  }

  verificarObrigatorios() {
    for (const tipo of [...this.cfg.documentos_cliente_obrigatorios, ...this.cfg.documentos_tecnicos_obrigatorios]) {
      if (!this.tem(tipo)) this.r.falta(categoriaDoTipo(tipo), tipo);
    }
  }

  verificarLegibilidade() {
    for (const x of this.extracoes) {
      if (x.dados && x.dados.legivel === false) this.r.falta(categoriaDoTipo(x.tipo), `${x.tipo} legível`);
    }
  }

  regraCpf() {
    const atual = this.campo('CPF');
    let candidatos = this.dados('identidade')
      .filter((x) => Documento.cpfValido(x.dados.cpf))
      .map((x) => ({ valor: Texto.digitos(x.dados.cpf), fonte: x.caminho }));
    if (!candidatos.length) {
      candidatos = this.dados('conta')
        .filter((x) => Documento.cpfOuCnpjValido(x.dados.cpf_cnpj_titular))
        .map((x) => ({ valor: Texto.digitos(x.dados.cpf_cnpj_titular), fonte: x.caminho }));
    }
    const escolhido = this.escolher('CPF', candidatos);
    if (escolhido) {
      if (atual.vazio || Texto.digitos(atual.valor) !== escolhido.valor) this.r.definir('CPF', atual, escolhido.valor, escolhido.fonte);
      return;
    }
    if (this.r.conflitos.some((c) => c.campo === 'CPF')) return;
    if (atual.vazio || !Documento.cpfOuCnpjValido(atual.valor)) this.r.falta('cliente', 'CPF legível');
  }

  regraDataNascimento() {
    const atual = this.campo('DATA_NASCIMENTO');
    const cand = this.dados('identidade')
      .filter((x) => Documento.dataValida(x.dados.data_nascimento))
      .map((x) => ({ valor: x.dados.data_nascimento, fonte: x.caminho }));
    const escolhido = this.escolher('DATA_NASCIMENTO', cand);
    if (escolhido && (atual.vazio || atual.valor !== escolhido.valor)) this.r.definir('DATA_NASCIMENTO', atual, escolhido.valor, escolhido.fonte);
  }

  // Leitura de foto só é aceita com confiança ALTA (o modelo se auto-avalia;
  // MEDIA/BAIXA vira pendência para humano, não dado gravado).
  regraDisjuntor() {
    const atual = this.campo('DISJUNTOR');
    const leituras = this.dados('foto_disjuntor')
      .filter((x) => Number(x.dados.corrente_a) > 0 && Texto.norm(x.dados.confianca) === 'ALTA');
    const escolhido = this.escolher('DISJUNTOR', leituras.map((x) => ({ valor: String(Number(x.dados.corrente_a)), fonte: x.caminho })));
    if (escolhido) {
      if (atual.vazio || parseInt(atual.valor, 10) !== Number(escolhido.valor)) this.r.definir('DISJUNTOR', atual, escolhido.valor, escolhido.fonte);
      return;
    }
    if (atual.vazio && !this.r.conflitos.some((c) => c.campo === 'DISJUNTOR')) this.r.falta('cliente', 'foto nítida do disjuntor');
  }

  // Datasheet cobre uma série inteira: o agente CONFERE, não corrige.
  regraEquipamentos() {
    const consta = (modelo, lista) => (lista || []).some((m) => {
      const a = Texto.compacto(modelo); const b = Texto.compacto(m);
      return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
    });
    const ds = this.dados('datasheet_modulo');
    for (const m of this.modulos) {
      if (!ds.length) break;
      const doc = ds.find((x) => consta(m.modelo, x.dados.modelos));
      if (!doc) { this.r.conflito('equipamento', `Módulo ${m.modelo}`, []); continue; }
      const pot = (doc.dados.potencias_wp || []).map(Number);
      if (m.wp && pot.length && !pot.includes(Number(m.wp))) this.r.conflito('equipamento', `Potência do módulo ${m.modelo}`, []);
    }
    const dsInv = this.dados('datasheet_inversor');
    const certs = this.dados('certificado_inversor');
    for (const inv of this.inversores) {
      if (dsInv.length && !dsInv.some((x) => consta(inv.modelo, x.dados.modelos))) this.r.conflito('equipamento', `Inversor ${inv.modelo}`, []);
      if (certs.length && !certs.some((x) => consta(inv.modelo, x.dados.modelos))) this.r.conflito('equipamento', `Certificado ${inv.modelo}`, []);
    }
  }

  regraPotencia() {
    if (!this.modulos.length || this.modulos.some((m) => !m.wp)) return;
    const atual = this.campo('POTENCIA');
    const kwp = this.modulos.reduce((s, m) => s + m.qtd * m.wp, 0) / 1000;
    const n = parseFloat((atual.valor || '').replace(',', '.'));
    if (atual.vazio || !Number.isFinite(n) || Math.abs(n - kwp) > 0.005) {
      this.r.definir('POTENCIA', atual, String(Math.round(kwp * 100) / 100), 'qtd × Wp');
    }
  }

  verificarDebito() {
    const conta = this.dados('conta').find((x) => x.dados.debito_em_aberto === true);
    if (conta) this.r.debito = { tem: true, fonte: conta.caminho };
  }
}

// Prioridade do roteamento (ordem importa e é coberta por teste):
//   1. pendência do cliente            → AGUARDANDO_CLIENTE
//   2. só débito na distribuidora      → QUITACAO_DEBITOS
//   3. técnico/equipamento/sistema     → ANALISE_TECNICA
//   4. nada pendente                   → EM_ANDAMENTO
export function rotear(r) {
  const cats = r.categorias();
  if (cats.has('cliente')) return 'AGUARDANDO_CLIENTE';
  if (r.debito.tem) return 'QUITACAO_DEBITOS';
  if (cats.has('tecnico') || cats.has('equipamento') || cats.has('sistema') || cats.has('conferencia')) return 'ANALISE_TECNICA';
  return 'EM_ANDAMENTO';
}

export function analisar(entrada) {
  const r = new AnalisadorDocumental(entrada).executar();
  return { destino: rotear(r), ...r };
}
