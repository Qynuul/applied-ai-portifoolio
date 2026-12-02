# Applied AI Engineer: visão geral do portfólio

> Resumo de uma página dos sistemas que projetei e coloquei em produção. O detalhe técnico de cada um está nos case studies linkados.
> Dados da empresa e de clientes foram removidos; exemplos e testes usam dados sintéticos ([política](SANITIZATION.md)).

## Perfil

Engenheiro de IA aplicada. Levo LLMs para processos operacionais reais: extração de documentos, decisão automatizada com auditoria, integração com sistemas corporativos (Microsoft 365, Slack, WhatsApp) e automação de portais. Meu foco é **confiabilidade**: eval antes de deploy, guardrails contra alucinação, custo e latência medidos, e o humano no loop onde o erro é caro.

## Os sistemas em 30 segundos

| Sistema | Problema | O que construí | Resultado técnico |
|---|---|---|---|
| [**Agente documental com LLM**](01-agente-documental-ia/) | Conferência manual de dossiês (identidade, conta de energia, registros técnicos, datasheets) para homologar usinas solares | Pipeline n8n: varre a pasta do cliente → Claude extrai cada PDF ou foto para JSON por esquema → motor de regras valida, cruza fontes, preenche, corrige e roteia a tarefa → relatório no Slack | 20–26 s e ≈ US$ 0,05 por tarefa; teto de 520 tarefas/dia; 23 testes; eval harness com gate de CI |
| [**Robô RPA de portais**](02-robo-portais-rpa/) | Emissão manual de registros técnicos em portais governamentais, com boleto e arquivamento | Serviço FastAPI + Playwright com fila de jobs, callback para o orquestrador, dry-run, autoteste e handoff humano para captcha e anti-bot | Emissão → cobrança → arquivamento automatizados; acionado sozinho pelo agente documental |
| [**Orquestrador de projetos FV**](03-orquestrador-projetos-fv/) | Etapas de projeto controladas à mão, documentos dispersos | Máquina de estados sobre o Planner + módulo de documentos no SharePoint, versionados | Transições validadas, pastas padronizadas, módulos reutilizados pelo agente |
| [**Gateway WhatsApp**](04-whatsapp-gateway/) | Atendimento em celulares pessoais, risco de bloqueio do número | Webhook Meta Cloud API, envio só com opt-in, guardião de qualidade do número | Em construção (compliance-first) |

## Como penso a engenharia de LLM

**1. A LLM extrai, o código decide.** O modelo devolve JSON por esquema; validação, consenso entre documentos e roteamento ficam num motor determinístico sem I/O, testável e explicável. Toda alteração gravada carrega o arquivo-fonte e a regra que a justificou.

**2. Omissão é melhor que alucinação.** Guardrails em camadas:
- prompt com `null` explícito;
- validação de CPF/CNPJ por dígito verificador e de datas reais;
- conflito entre fontes nunca é resolvido pela IA;
- leitura de foto só é aceita com auto-avaliação de confiança ALTA;
- qualquer falha (download, JSON inválido, `max_tokens`, `refusal`) vira pendência humana, não dado.

**3. Eval antes de deploy.** Harness com três modos:
- extração ao vivo contra gabarito;
- replay de respostas gravadas, a custo zero;
- decisão (casos-limite do roteamento).

Métrica principal: **taxa de alucinação ≤ 1%**, junto com acurácia por campo, JSON válido, omissão, p50/p95 e US$/doc. O script reprova com exit 1, servindo de gate de CI para mudanças de prompt ou modelo.

**4. Shadow mode e dry-run.** Todo sistema tem um modo que mostra o que faria sem gravar. Foi assim que o agente foi validado antes do go-live, e é isso que dá confiança ao time para adotar.

**5. Medir antes de otimizar.** Os números vêm das execuções de produção (tokens por documento, latência por etapa). Cada otimização do backlog tem uma hipótese e um eval:
- reduzir o esforço de raciocínio na extração;
- adotar saída estruturada;
- usar a Batch API (fluxo não interativo, 50% mais barato);
- usar um modelo menor para fotos.

Também registrei o que **não** compensa: prompt caching, porque o prefixo estável é pequeno e o documento muda a cada request.

## Testes

| Camada | Como |
|---|---|
| Unidade | 23 testes (`node --test`, 0 dependências): validadores, precedência das filas, anti-alucinação, conferência de equipamentos, parser da resposta da LLM |
| Eval de decisão | 12 casos-limite sintéticos com gate de 100% |
| Eval de extração | Golden set rotulado à mão (em construção), com gate de alucinação, acurácia e JSON |
| Smoke / sintético | Autoteste do robô (ambiente, logins, cada portal com screenshot) e teste de logins |
| Pré-produção | Modo teste (shadow) e previews (dry-run) |
| Integridade de deploy | Cada sub-workflow devolve sua versão; se divergir da configuração, nada é gravado |

## Dimensionamento (agente documental)

- **Medido:** 20–26 s/tarefa; extração 12–16 s; motor de regras 150–250 ms; ~16–21 mil tokens de entrada e 1,4–2,4 mil de saída por tarefa (≈ US$ 0,05–0,06).
- **Capacidade:** 52 ciclos/dia × 10 tarefas = 520 tarefas/dia; um lote cheio leva ~4–5 min, numa janela de 15 min; lock com TTL de 45 min contra execuções sobrepostas.
- **Gargalos, em ordem:** throttling do Microsoft Graph → processamento serial (proposital) → rate limit da API da LLM.
- **Escala horizontal:** workers do n8n em modo fila, particionados por fila ou distribuidora, com lock por tarefa.

## Stack

**IA:** Claude API (Messages, visão, PDF nativo), prompt e esquemas versionados, evals, estimativa de custo por token
**Orquestração:** n8n (sub-workflows, agendamento, webhooks, configuração centralizada)
**Backend e automação:** Python, FastAPI, Playwright, JavaScript/Node.js
**Integrações:** Microsoft Graph (Planner, OneDrive, SharePoint, OAuth device code), Slack, WhatsApp / Meta Cloud API
**Operação:** VPS Linux, observabilidade por log sequencial e screenshots, runbooks de autoteste

## Lições que levo para o próximo projeto

- Montar o golden set **antes** do primeiro prompt.
- Usar saída estruturada desde a v1.
- Com sistemas de terceiros (portais, APIs da Meta), investir primeiro em observabilidade e em handoff humano, depois em funcionalidade.
