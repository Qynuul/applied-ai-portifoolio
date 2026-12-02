# ZipZop: WhatsApp oficial (Meta Cloud API) com consentimento e freio de qualidade

> **Papel:** arquitetura e implementação
> **Stack:** n8n · WhatsApp Business Platform (Meta Cloud API, webhooks) · Postgres · JavaScript
> **Status:** construído e testado, **ainda não publicado** (aguarda número oficial e templates aprovados)
> **Confidencialidade:** número, textos comerciais e IDs removidos.

---

## 1. Problema

O atendimento comercial pelo WhatsApp acontecia em celulares pessoais: sem histórico central, sem registro de consentimento e com risco de o número ser rebaixado ou bloqueado pela Meta por envio de mensagens não solicitadas.

## 2. Por que "compliance-first"

O ativo mais caro é o **número**: um número com qualidade RED perde limite de envio e pode ser bloqueado. Por isso os guardrails vieram **antes** das funcionalidades de atendimento:

1. ninguém recebe mensagem ativa sem **aceite registrado**;
2. "SAIR" funciona sempre e na hora;
3. um **guardião** pausa todos os envios quando a qualidade cai, e só uma pessoa despausa.

## 3. Arquitetura

```mermaid
flowchart LR
  META[Meta Cloud API] -->|GET verify token| W1
  META -->|POST mensagens e status| W1[W1 Receber<br/>extrair eventos · intent por regra]
  W1 -->|INSERT ... ON CONFLICT| DB[(Postgres<br/>contatos · aceites · mensagens · envios · controle)]
  W1 -->|1º contato| BV[Boas-vindas com botões<br/>Sim, quero / Agora não]
  W1 --> W3[W3 Distribuição para vendedoras<br/>próxima etapa]
  SIS[Sistemas internos] -->|POST autenticado| W4[W4 Enviar template<br/>aceite · opt-out · pausa · limite diário]
  W4 --> META
  W5[W5 Guardião · a cada 30 min] -->|quality_rating + taxas 24 h| DB
  W5 -->|UPDATE controle SET pausado| DB
```

| Componente | Decisões |
|---|---|
| **W1 Receber** ([`src/events.js`](src/events.js)) | Um item por mensagem ou status. Intenção por **regra**: palavra exata "SAIR/PARAR/STOP…" ou ID do botão. Não usa LLM, para não haver falso positivo em opt-out. Idempotência por `wa_message_id UNIQUE`, porque a Meta reentrega. Origem (anúncio × orgânico) registrada |
| **Consentimento** ([`sql/schema.sql`](sql/schema.sql)) | Cada aceite, recusa ou opt-out grava **a pergunta exata, a resposta e o ID da mensagem**: prova de consentimento para a LGPD |
| **W4 Enviar** ([`src/policy.js`](src/policy.js)) | Webhook autenticado por header. Ordem de checagem = prioridade: configuração > pausa global > opt-out > aceite > limite diário. Bloqueio responde **403 com o motivo**; falha da Meta responde **502** |
| **W5 Guardião** ([`src/policy.js`](src/policy.js)) | A cada 30 min lê o `quality_rating` na Meta e as taxas de 24 h. Pausa se YELLOW/RED, falhas > 5% ou opt-out > 2% (com amostra mínima de 20 envios, para não pausar por ruído). Não repete a pausa |

## 4. Testes

```bash
npm test   # 14 testes
```

- "SAIR" em qualquer caixa é opt-out; "quero **sair** com a instalação" **não** é.
- Botões de aceite e recusa; status de falha; payload vazio não quebra.
- Envio bloqueado sem aceite, com opt-out, em pausa e no limite. A pausa global vence tudo.
- Guardião: qualidade, taxas com amostra mínima, sem pausa duplicada.
- Validação de assinatura HMAC (ver lacunas).

## 5. Lacunas conhecidas antes do go-live

| Lacuna | Situação |
|---|---|
| **Assinatura `X-Hub-Signature-256`** | O W1 valida só o *verify token* do GET. A validação HMAC do POST está implementada e testada aqui ([`assinaturaValida`](src/policy.js)), mas **ainda não está no workflow** |
| "Avisar equipe" na pausa | Nó placeholder; falta ligar a e-mail ou Teams |
| W3 (distribuição entre vendedoras) | Próxima etapa |

## 6. Próximo passo com IA

Classificar a intenção de mensagens livres ("quero orçamento", "status do meu projeto") com LLM e saída estruturada, **medida contra um conjunto rotulado** (matriz de confusão por intenção) antes de automatizar qualquer resposta. Opt-out continua por regra.
