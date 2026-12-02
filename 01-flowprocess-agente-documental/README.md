# FlowProcess: agente documental com LLM para homologação de usinas solares

> **Papel:** Applied AI Engineer (concepção, arquitetura, implementação, operação)
> **Stack:** n8n (orquestração) · Claude Sonnet 5.5 via Messages API (visão + PDF) · Microsoft Graph (Planner + OneDrive) · Slack · JavaScript
> **Status:** em produção desde nov/2026, rodando a cada 15 min em dias úteis
> **Confidencialidade:** dados, nomes, IDs e regras específicas da empresa foram removidos ou trocados por equivalentes genéricos. Todos os exemplos e testes deste repositório usam dados sintéticos.

---

## 1. Problema

Para conectar um sistema fotovoltaico à rede, a distribuidora de energia exige um dossiê por cliente: documento de identidade, conta de energia, TRT/ART (registro de responsabilidade técnica), datasheets e certificado INMETRO do inversor, fotos do padrão de entrada e, em algumas distribuidoras, procuração.

O processo antes do agente:

- Um analista abria a tarefa no Planner, procurava a pasta do cliente no OneDrive (3 níveis de subpastas, nomes fora do padrão e cópias "(1)"), abria cada PDF ou foto e conferia tudo manualmente.
- Os erros mais caros eram silenciosos: CPF digitado errado, conta em nome de outra pessoa sem termo de posse, modelo de inversor fora do certificado. A distribuidora reprova, e o projeto volta semanas na fila.
- Não havia trilha de auditoria de por que uma tarefa foi para cada fila.

**Objetivo:** automatizar a triagem documental (ler, conferir, preencher, encaminhar) sem tirar o humano das decisões de risco e sem jamais gravar um dado inventado.

## 2. Solução em uma frase

Um pipeline de **extração com LLM + decisão determinística**: o Claude só *lê* os documentos e devolve JSON por esquema; quem *decide* (preencher, corrigir, para qual fila mandar) é um motor de regras em código puro, testável e auditável.

## 3. Arquitetura

```mermaid
flowchart LR
  T[Agendador<br/>*/15 7-19 seg-sex] --> O[DOC_00 Orquestrador<br/>config única · lock · lote ≤10]
  O -->|1 tarefa por vez| P[DOC_10 Processar tarefa]
  P --> R20[DOC_20 Planner<br/>ler/gravar via Graph]
  P --> R30[DOC_30 Pasta do cliente<br/>busca + inventário + classificação]
  P --> R40[DOC_40 Extração<br/>Claude: PDF/imagem → JSON]
  P --> R50[DOC_50 Regras<br/>validação · consenso · roteamento]
  R50 --> R20
  O --> R60[DOC_60 Relatório Slack]
  O -->|faltou TRT| RPA[Robô RPA de portais<br/>job assíncrono + callback]
  RPA -->|webhook| R70[DOC_70 Resultado do robô]
```

**Decisões de arquitetura e o porquê:**

| Decisão | Alternativa descartada | Motivo |
|---|---|---|
| Workflow com etapas fixas, LLM só na extração | Agente autônomo com tools | O fluxo é enumerável e a saída grava em sistema de registro; o custo de erro é alto e precisa ser auditável. Agente só onde a decisão é aberta. |
| Motor de regras em JS puro (sem I/O) | Pedir à LLM o destino da tarefa | Determinismo, teste unitário, explicabilidade linha a linha no histórico da tarefa. |
| Um request por documento, esquema por tipo | Um request com todos os anexos | Isola falhas (um PDF corrompido não derruba a tarefa), esquema menor = menos alucinação, retry granular. |
| Classificação de arquivo por heurística (pasta + nome), LLM só no `desconhecido` | LLM classificando tudo | ~0 custo para a maioria; a IA entra só onde a heurística falha (clientes "fora da plataforma"). |
| Fachada e poste: só existência, sem leitura | Ler todas as fotos | Corte de custo: não há campo a extrair dessas fotos. |
| Config centralizada no orquestrador, sub-workflows sem constantes | IDs espalhados | Um só ponto de mudança e um guard (`Validar config`) que falha cedo com mensagem clara. |
| Versão semântica devolvida por cada sub-workflow | Confiar no "publicado" | Detecta sub-workflow editado e não publicado, que já causou gravação inconsistente. A tarefa **não grava** se as versões divergem. |

## 4. Engenharia de LLM

### 4.1 Prompt e contrato de saída

- System prompt curto e restritivo: *"Use null quando o dado não aparecer ou estiver ilegível. Nunca invente nem deduza."* Normalização de formato (CPF sem pontuação, datas `dd/mm/aaaa`, MAIÚSCULAS) para simplificar a comparação no código.
- Um **esquema JSON por tipo de documento** ([`evals/prompt.mjs`](evals/prompt.mjs)), incluindo campos de **auto-avaliação**: `legivel` (todos) e `confianca: ALTA|MEDIA|BAIXA` (fotos).
- Para a conta de energia, cada código vai no campo do **rótulo impresso** (conta contrato × código do cliente × instalação). Essa foi a principal causa de troca de campo nas primeiras versões.
- Tipo `desconhecido`: classifica e extrai no mesmo request (`{"tipo_identificado": ..., "dados": {...}}`), sem uma segunda chamada.

### 4.2 Guardrails contra alucinação (defesa em camadas)

1. **Prompt:** `null` explícito para ausente ou ilegível.
2. **Validação estrutural:** CPF/CNPJ por dígito verificador e datas reais (rejeita 31/02). Valor inválido é descartado, nunca gravado.
3. **Consenso entre fontes:** se dois documentos trazem CPFs diferentes, o motor **não escolhe**. Registra conflito e manda para humano.
4. **Limiar de confiança:** leitura de foto só grava com `confianca = ALTA`; `MEDIA` ou `BAIXA` vira pendência.
5. **Conferir, não corrigir:** o datasheet cobre uma série inteira, então o modelo informado é *conferido* contra a lista, nunca sobrescrito.
6. **Degradação controlada:** download falhou, JSON inválido, `max_tokens` ou `refusal` viram `sem_acesso` → fila de **Análise Técnica** (falha nossa, não do cliente). Formato ou tamanho não suportado → pendência do cliente.
7. **Não sobrescrever texto humano:** se o campo contém texto da equipe (ex.: "NÃO FAZER"), registra divergência em vez de trocar.
8. **Modo teste:** flag que executa tudo e mostra o resultado, sem gravar nada (shadow mode). Foi usada na validação antes do go-live.

### 4.3 Roteamento (prioridade coberta por teste)

```
pendência do cliente → AGUARDANDO_CLIENTE   (mesmo com débito)
só débito na conta   → QUITAÇÃO_DE_DÉBITOS
TRT/equipamento/sistema/conferência → ANÁLISE_TÉCNICA
nada pendente        → EM_ANDAMENTO
```

Cada execução escreve no histórico da tarefa **o que mudou, de onde veio (arquivo-fonte) e por quê**, por exemplo `CORRIGIDO CPF: X → Y (identidade.pdf)`. Isso é a trilha de auditoria.

## 5. Testes

[`tests/rules-engine.test.js`](tests/rules-engine.test.js): **23 testes, 0 dependências** (`node --test`).

| Suíte | O que garante |
|---|---|
| Validadores | CPF/CNPJ (DV, sequências repetidas), datas reais, normalização de acentos |
| Roteamento | As 4 filas e a precedência (cliente > débito > técnico) |
| Anti-alucinação | Conflito entre fontes não grava; DV inválido é descartado; confiança MEDIA não sobrescreve; ilegível vira pendência |
| Equipamentos | Modelo fora do datasheet, potência não listada, inversor sem certificado |
| Parser da LLM | JSON em cerca de código, texto em volta, JSON truncado, `max_tokens`, reclassificação de `desconhecido`, contabilidade de tokens |

```bash
npm test     # 23 pass, 0 fail
```

## 6. Evals

O harness está em [`evals/run-eval.mjs`](evals/run-eval.mjs) e tem três modos:

| Modo | Comando | Custo | Uso |
|---|---|---|---|
| Decisão (offline) | `npm run eval -- --routing` | US$ 0 | Casos-limite do roteamento. Gate = 100% |
| Replay | `npm run eval:replay` | US$ 0 | Reavalia respostas gravadas após mudar parser, regras ou normalização |
| Extração ao vivo | `npm run eval` | ~US$ 0,01/doc | Golden set rotulado à mão (documentos reais, **não publicáveis**: formato em `extraction.example.jsonl`) |

**Métricas e limiares (exit 1 se violar; os modos offline rodam no [CI](../.github/workflows/ci.yml) a cada push):**

| Métrica | Definição | Limiar |
|---|---|---|
| `hallucination_rate` | campo preenchido quando o gabarito é `null` | **≤ 1%** |
| `field_accuracy` | acerto por campo após normalização (listas como conjunto) | ≥ 95% |
| `json_valid_rate` | respostas parseáveis | ≥ 99% |
| `omission_rate` | `null` quando o gabarito tem valor | monitorado (vira pendência humana, não erro grave) |
| `routing_accuracy` | destino correto nos casos-limite | 100% |
| p50/p95 de latência, tokens/doc, US$/doc | operacional | monitorado |

A métrica principal é a **taxa de alucinação, não a acurácia**. Omitir custa um clique do analista; inventar um CPF custa uma reprovação na distribuidora. O sistema foi desenhado para trocar omissão por segurança.

**O que é medido hoje, sem maquiagem:**

| Eval | Dados | Status |
|---|---|---|
| Decisão (roteamento) | 12 casos-limite **sintéticos** | 100%, roda no CI |
| Replay | 5 respostas **sintéticas** com 1 alucinação, 1 omissão e 1 JSON truncado plantados | O CI verifica que o gate **reprova** essa amostra (teste do próprio gate) |
| Extração ao vivo | Documentos reais de clientes | **Sem número publicado.** Os documentos não podem sair da empresa, e o golden set rotulado ainda não foi montado. O go-live foi validado em **modo teste (shadow)**, com conferência humana do resultado de cada tarefa antes de liberar a gravação |

O harness está pronto para receber o golden set. Até ele existir, não publico acurácia de extração.

## 7. Dimensionamento e números de produção

Medido nas execuções de produção de 01/12/2026 (amostra pequena; a retenção de execuções do n8n é curta):

| Medida | Valor observado |
|---|---|
| Tarefa completa com IA (DOC_10) | **20–26 s** (n=5) |
| Extração (DOC_40, 5–7 documentos) | 12–16 s; chamadas ao Claude ≈ 11 s |
| Inventário da pasta (3 níveis, Graph) | 4–6 s |
| Motor de regras (DOC_50) | **150–250 ms** |
| Ciclo sem trabalho (lista fila e sai) | 5–10 s |
| Lote de 7 tarefas (execução manual) | 136 s |
| Tokens por documento | 2k–6k de entrada (PDF/imagem), 60–1,1k de saída |
| Tokens por tarefa | ~16k–21k de entrada, 1,4k–2,4k de saída |
| **Custo por tarefa** | **≈ US$ 0,05–0,06** (Sonnet 5.5 a US$ 2/US$ 10 por MTok, preço de tabela) |
| Execuções com erro de plataforma | 0 de 92 no período retido (falhas de documento são tratadas como dado, não como crash) |

**Capacidade e limites:**

- Cadência: 52 ciclos/dia útil × até 10 tarefas = **teto de 520 tarefas/dia**. Um lote cheio leva ~4–5 min, abaixo da janela de 15 min.
- Concorrência: lock em `staticData` com TTL de 45 min. Uma execução que quebra no meio não trava a fila para sempre.
- Custo no teto: 520 × US$ 0,056 ≈ **US$ 29/dia**. No volume real, é uma fração disso. Dinheiro não é o gargalo.
- Gargalos reais, em ordem: (1) throttling do Microsoft Graph na varredura de pastas, (2) processamento serial de tarefas (proposital, para não disputar o mesmo cliente), (3) rate limit da API do Claude, que só aparece com paralelismo.
- Escalar horizontalmente: as tarefas são independentes, então dá para particionar por fila ou distribuidora e subir *workers* do n8n em modo fila (Redis). O lock passa a ser por tarefa, não global.

## 8. Otimizações identificadas (backlog com hipótese mensurável)

| Alavanca | Hipótese | Como validar |
|---|---|---|
| `effort: low` na extração | Numa conta de energia, 868 dos 1.091 tokens de saída foram *thinking*. Extração não precisa de raciocínio longo | Eval ao vivo: mesma `field_accuracy` com menos tokens de saída e menor p95 |
| Structured outputs (`output_config.format`) | Elimina a classe "JSON fora do formato" | `json_valid_rate` = 100% no replay |
| Message Batches API | O fluxo não é interativo (ciclo de 15 min), então dá para pagar 50% menos | Custo/tarefa cai pela metade com o mesmo eval |
| Haiku 5.5 para fotos | Leitura de etiqueta e medidor é tarefa simples | Eval por tipo (`por_tipo`) decide o modelo por documento |
| Prompt caching | **Não compensa:** o prefixo estável (system + esquema) fica abaixo do mínimo cacheável e o documento muda a cada request | Medido: `cache_read_input_tokens = 0`; mantido sem cache |

## 9. Resultados

**Impacto no negócio** (estimativas internas, medidas na operação; não verificáveis externamente):

| | Antes | Depois |
|---|---|---|
| Análise documental de 5 clientes | ~30 min | **~2 min** |
| Projetos com erro que chegava à engenharia | ~2 em cada 10 (≈20%) | **0%** |
| Erros de digitação | recorrentes | **−100%** |
| Escala | n/a | ~120 clientes processados (≈20 de teste); ~12 funcionários na operação, 6 recebem os avisos no Slack |

- Triagem documental 100% automatizada nas tarefas dentro do escopo. O analista passa a atuar só nas pendências que o agente aponta, com o arquivo-fonte de cada uma.
- Integração ponta a ponta com o robô RPA ([FlowCraft](../02-flowcraft-rpa-portais/)): se falta TRT, o agente aciona a emissão automaticamente e recebe o resultado por webhook.
- Trilha de auditoria por tarefa: o que mudou, de qual arquivo e por qual regra.

## 10. O que eu faria diferente

- Teria montado o golden set **antes** do primeiro prompt. A validação em shadow mode funcionou, mas não gera um número reprodutível.
- Teria versionado o prompt fora do nó do n8n desde o início (aqui ele foi extraído para `evals/prompt.mjs`).
- Teria usado structured outputs desde a v1, em vez de um parser tolerante.

---

### Estrutura deste diretório

```
src/rules-engine.js     motor de regras (sanitizado), sem I/O
src/parse-llm.js        parser tolerante + degradação controlada
tests/                  23 testes unitários (node --test)
evals/run-eval.mjs      harness: extração ao vivo, replay, roteamento; exit 1 = gate
evals/prompt.mjs        prompt e esquemas versionados
evals/golden/           casos sintéticos (routing, replay) e formato do golden set (example)
```
