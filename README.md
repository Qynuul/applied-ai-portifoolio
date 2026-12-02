# Applied AI Engineering: portfólio de sistemas em produção

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

Quatro sistemas que projetei e coloquei em operação numa empresa de engenharia de energia solar (B2B). Eles combinam LLMs (Claude), código determinístico, RPA e integrações com Microsoft 365 e WhatsApp.

> Dados da empresa e de clientes foram removidos. O código aqui é **reescrito e sanitizado** a partir dos sistemas reais, e todos os testes usam **dados sintéticos** ([política](SANITIZATION.md)).
> **Resumo de uma página:** [PORTFOLIO.md](PORTFOLIO.md)

| Sistema | O que faz | Onde a IA entra | Medido em produção | Neste repo |
|---|---|---|---|---|
| [**FlowSolar**](03-flowsolar-planta-fv/) | Tarefa do Planner → dimensionamento elétrico → planta DXF pronta | Haiku lê o pedido; Sonnet lê datasheets (com cache) e revisa o projeto | **53–69 s por planta** (vs. ~25 min manual, estimativa da equipe) · ≈ US$ 0,045/planta | Dimensionamento, validação física do datasheet, revisor, DXF · **29 testes** |
| [**FlowProcess**](01-flowprocess-agente-documental/) | Triagem do dossiê do cliente: lê, confere, preenche e roteia a tarefa | Claude extrai cada documento para JSON por esquema; quem decide é código | 20–26 s e ≈ US$ 0,05 por tarefa · teto de 520 tarefas/dia | Motor de regras, parser, **eval harness** · **23 testes + 2 evals** |
| [**FlowCraft**](02-flowcraft-rpa-portais/) | RPA de emissão de registros técnicos em portais governamentais | Sem LLM; humano no loop para anti-bot | Acionado pelo FlowProcess via API + callback | Runner, verificação humana remota, coordenadas · **13 testes** |
| [**ZipZop**](04-zipzop-whatsapp/) | WhatsApp oficial com consentimento (LGPD) e freio de qualidade | Por regra (opt-out nunca depende de LLM) | Construído e testado; aguarda go-live | Eventos, política de envio, guardião, schema SQL · **14 testes** |

**Impacto no negócio** (estimativas internas, não verificáveis externamente): planta elétrica de ~25 min para ~1 min e ~80 h/mês por funcionário liberadas (FlowSolar); análise documental de 5 clientes de ~30 min para ~2 min e erros que chegavam à engenharia de ~20% para 0% (FlowProcess); emissão de ART/TRT de 1–4 h/dia para ~5 min (FlowCraft). Detalhes em [PORTFOLIO.md](PORTFOLIO.md).

**CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) roda a cada push:
- os 79 testes (JS e Python);
- o eval de roteamento, com gate de 100%;
- um **teste do próprio gate**, que precisa reprovar uma amostra com alucinação plantada.

## Como os sistemas se conectam

```mermaid
flowchart LR
  PL[(Planner)] --> FP[FlowProcess<br/>triagem documental]
  FP -->|faltou TRT| FC[FlowCraft<br/>RPA de portais]
  FC -->|callback| FP
  PL --> FS[FlowSolar<br/>planta FV]
  FS --> SP[(SharePoint)]
  FP --> SL[Slack]
  ZZ[ZipZop<br/>WhatsApp] -.próxima integração.-> PL
```

## Princípios que aparecem em todos

1. **A LLM lê, o código decide.** Cálculo elétrico, validação de CPF/CNPJ, roteamento de filas e envio de mensagem são determinísticos e testados.
2. **Omissão > alucinação.** Leitura duvidosa vira pendência humana, com o arquivo-fonte; nunca vira dado gravado.
3. **Validar o que a IA leu:** dígito verificador, coerência física do datasheet (Vmp×Imp ≈ Pmax), consenso entre documentos.
4. **Modelo certo por tarefa:** Haiku para texto simples, Sonnet para datasheet e revisão, cache para não ler duas vezes, texto em vez de imagem quando o PDF tem texto.
5. **Modos de teste em todo sistema:** shadow mode, dry-run e autoteste antes de gravar.
6. **Números medidos, não estimados.** Onde não há medição, o texto diz isso.

## Rodando

```bash
cd 01-flowprocess-agente-documental && npm test && node evals/run-eval.mjs --routing
```

```bash
cd 03-flowsolar-planta-fv && npm test && python -m pytest tests
```

```bash
cd 04-zipzop-whatsapp && npm test
```

```bash
python -m pytest 02-flowcraft-rpa-portais/tests
```

Requisitos: Node 22+, Python 3.12+, `pip install pytest ezdxf`.
