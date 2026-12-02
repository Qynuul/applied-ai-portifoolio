# Case Study: gateway de atendimento por WhatsApp (Meta Cloud API), compliance-first

> **Papel:** arquitetura e implementação
> **Stack:** n8n · WhatsApp Business Platform (Meta Cloud API, webhooks) · JavaScript
> **Status:** em construção. Este documento é um *design case study*: decisões e trade-offs antes do go-live.
> **Confidencialidade:** número, templates e fluxos de atendimento específicos removidos.

---

## 1. Problema

O atendimento a clientes e integradores pelo WhatsApp era feito em aparelhos pessoais: sem histórico central, sem controle de opt-in e com risco de bloqueio do número por envio em massa fora das políticas da Meta.

## 2. Arquitetura (por componente)

```mermaid
flowchart LR
  META[Meta Cloud API] -->|webhook| W1[W1 Receber mensagens<br/>validação de assinatura · dedupe]
  W1 --> ROUTER[Roteamento / atendimento]
  OUT[Sistemas internos] --> W4[W4 Enviar template<br/>só com opt-in registrado]
  W4 --> META
  W5[W5 Guardião de qualidade] -->|monitora| META
  W5 -->|degradou| STOP[Freio de envio + alerta]
```

| Componente | Decisão-chave |
|---|---|
| **W1 Receber** | Webhook único de entrada. Valida a assinatura da Meta, deduplica por ID da mensagem (a Meta reentrega) e responde 200 rápido, processando depois |
| **W4 Enviar template** | **Só envia para contato com opt-in registrado** (LGPD + política da Meta). Sem opt-in, o envio é recusado no código, não por convenção |
| **W5 Guardião de qualidade** | Acompanha o *quality rating* do número e a taxa de bloqueio. Se degradar, freia os envios proativos antes de a Meta rebaixar o limite |

## 3. Por que "compliance-first"

O ativo mais caro é o **número**. Um número rebaixado ou bloqueado para todo o atendimento. Por isso os guardrails (opt-in obrigatório e freio de qualidade) foram construídos **antes** das funcionalidades de atendimento.

## 4. Plano de testes (pré-go-live)

| Teste | Critério |
|---|---|
| Webhook com assinatura inválida | Rejeitado (401), nada processado |
| Mesma mensagem entregue 2× | Processada 1× |
| Envio de template sem opt-in | Bloqueado e registrado |
| Quality rating simulado em queda | Envio proativo pausado + alerta |
| Carga: rajada de webhooks | Nenhuma perda; latência de ACK < limite da Meta |

## 5. Próximos passos com IA (Applied AI)

- Classificação de intenção da mensagem recebida com LLM e saída estruturada (intenção + entidades), com **eval de classificação** (matriz de confusão por intenção) antes de automatizar respostas.
- Respostas automáticas só para intenções de baixo risco (ex.: status de projeto vindo do Planner); o resto vai para humano com resumo pronto.
