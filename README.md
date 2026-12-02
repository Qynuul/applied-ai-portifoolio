# Portfólio: Applied AI Engineering (case studies)

Sistemas de IA aplicada e automação que projetei e coloquei em produção para operações de engenharia de energia solar (B2B): extração de documentos com LLM, motor de decisão determinístico, RPA em portais governamentais e orquestração de processos.

> Todos os dados da empresa e de clientes foram removidos ou substituídos. Código e testes usam **dados sintéticos**. Ver [SANITIZATION.md](SANITIZATION.md).

> **Resumo de uma página:** [PORTFOLIO.md](PORTFOLIO.md)

| # | Case | Destaques técnicos | Status |
|---|---|---|---|
| 01 | [Agente documental com LLM](01-agente-documental-ia/) | Claude (visão + PDF) → JSON por esquema · motor de regras testável · guardrails anti-alucinação · **eval harness com gate de CI** · 23 testes · custo e latência medidos em produção | Produção |
| 02 | [Robô RPA de portais](02-robo-portais-rpa/) | FastAPI + Playwright · jobs assíncronos com callback · human-in-the-loop para anti-bot e captcha · dry-run · autoteste | Produção |
| 03 | [Orquestração de projetos FV](03-orquestrador-projetos-fv/) | Máquina de estados sobre Planner · módulos versionados · SharePoint via Graph | Produção |
| 04 | [Gateway WhatsApp](04-whatsapp-gateway/) | Meta Cloud API · opt-in obrigatório · guardião de qualidade do número | Em construção |

## Como os sistemas se conectam

```mermaid
flowchart LR
  PL[(Planner)] --> AG[01 Agente documental]
  AG -->|extração| LLM[Claude API]
  AG -->|faltou TRT| RPA[02 Robô RPA]
  RPA -->|callback| AG
  PL --> FV[03 Orquestrador FV]
  FV --> SP[(SharePoint)]
  AG --> SL[Slack]
  WA[04 WhatsApp] -.futuro.-> AG
```

## Princípios que aparecem em todos os cases

1. **A LLM extrai, o código decide.** Decisões que gravam em sistema de registro são determinísticas e testadas.
2. **Omissão > alucinação.** Na dúvida, o sistema devolve para um humano, com o motivo e o arquivo-fonte.
3. **Shadow mode e dry-run antes de gravar.** Todo sistema tem um modo que mostra o que faria, sem fazer.
4. **Medir antes de otimizar.** Latência, tokens e custo por tarefa vêm de execuções reais; toda otimização tem uma hipótese e um eval.
5. **Human-in-the-loop desenhado, não improvisado:** pendências categorizadas, handoff para passos bloqueados e trilha de auditoria.

## Rodando o case 01 localmente

```bash
cd 01-agente-documental-ia
```

```bash
npm test
```

```bash
node evals/run-eval.mjs --routing
```

```bash
node evals/run-eval.mjs --replay evals/golden/replay-sample.jsonl
```

O último comando **reprova de propósito**: a amostra sintética contém uma alucinação e um JSON truncado, para demonstrar o gate.
