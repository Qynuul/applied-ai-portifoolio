# Applied AI Engineer: visão geral do portfólio

> Resumo de uma página. Detalhes técnicos, código e testes estão em cada case.
> Dados da empresa e de clientes foram removidos; o código é sanitizado e os testes usam dados sintéticos ([política](SANITIZATION.md)).

## Perfil

Engenheiro de IA aplicada. Levo LLMs para processos operacionais reais: leitura de documentos e datasheets, decisão automatizada com auditoria, geração de desenho técnico, RPA e integrações com Microsoft 365, Slack e WhatsApp. Meu foco é **confiabilidade**: o modelo lê, o código decide, tudo o que a IA produz é validado, os custos e a latência são medidos, e o humano entra onde o erro é caro.

## Os quatro sistemas

| Sistema | Problema | O que construí | Resultado |
|---|---|---|---|
| [**FlowSolar**](03-flowsolar-planta-fv/) | Projetista levava ~25 min por planta elétrica (estimativa da equipe), com risco de cálculo e de transcrição | Pipeline completo:<br>• parse da tarefa;<br>• leitura de datasheets por LLM, com validação física e cache;<br>• dimensionamento elétrico determinístico (strings, proteções, NBR 5410);<br>• revisão técnica por LLM;<br>• preenchimento do template DXF com geometria verificada | **53–69 s por planta** (n=8, produção) · ≈ US$ 0,045 de IA por planta · cálculo em 90 ms |
| [**FlowProcess**](01-flowprocess-agente-documental/) | Conferência manual de dossiês (identidade, conta, TRT, datasheets) para homologação | Claude extrai cada documento para JSON por esquema → motor de regras valida, cruza fontes, preenche, corrige e roteia → relatório no Slack | 20–26 s e ≈ US$ 0,05 por tarefa · teto de 520 tarefas/dia · eval harness com gate |
| [**FlowCraft**](02-flowcraft-rpa-portais/) | Emissão manual de registros técnicos em portais governamentais | FastAPI + Playwright com runner em thread única, fila, callback, dry-run, autoteste e verificação humana remota para anti-bot | Emissão → boleto → arquivamento automatizados; acionado pelo FlowProcess |
| [**ZipZop**](04-zipzop-whatsapp/) | Atendimento em celulares pessoais, sem consentimento registrado | Webhook da Meta, aceite com prova (LGPD), envio só com opt-in, guardião que pausa envios se a qualidade do número cai | Construído e testado; aguardando go-live |

## Impacto no negócio

> Estimativas internas, medidas na operação; não verificáveis externamente. O que é medido e reproduzível está nos testes e evals deste repo.

| Sistema | Antes → depois |
|---|---|
| FlowSolar | ~25 min → ~1 min por planta · ~80 h/mês por funcionário liberadas · erros de dimensionamento e de datasheet eliminados |
| FlowProcess | 5 clientes em ~30 min → ~2 min · projetos com erro chegando à engenharia ~20% → 0% · erros de digitação −100% |
| FlowCraft | 1–4 h/dia → ~5 min/dia na emissão de ART/TRT · de automação local frágil para serviço autônomo na VPS |

## Como uso LLMs

- **Divisão de trabalho explícita:**
  - **Haiku** para texto simples (pedido do cliente, documentos com texto);
  - **Sonnet** para datasheets e revisão técnica;
  - **código** para cálculo, validação, roteamento e desenho.
- **Contrato de saída:** JSON por esquema, `null` quando ausente, auto-avaliação (`legivel`, `confianca`).
- **Validação do que a IA leu:**
  - CPF/CNPJ por dígito verificador;
  - Vmp×Imp ≈ Pmax e coluna de potência certa no datasheet;
  - consenso entre documentos;
  - foto só com confiança ALTA.
- **Falha da IA nunca trava o fluxo:** vira `nao_revisado` ou pendência humana.
- **Custo sob controle:**
  - cache de datasheet por modelo de equipamento;
  - PDF com texto enviado como texto;
  - fotos sem conteúdo útil nem são lidas;
  - idempotência por assinatura (não reprocessa o que não mudou).

## Testes, evals e CI

| | O quê |
|---|---|
| **79 testes** | Motor de regras e parser (23) · dimensionamento elétrico, validação de datasheet e revisor (21) · DXF (8) · runner, verificação humana e coordenadas (13) · política de WhatsApp e guardião (14) |
| **Evals** | Harness com três modos (extração ao vivo, replay e roteamento). Métrica principal: **taxa de alucinação ≤ 1%**. Roteamento: 100% em 12 casos-limite sintéticos |
| **CI** | GitHub Actions roda tudo a cada push, inclusive um teste do próprio gate (precisa reprovar uma amostra com alucinação plantada) |
| **Limite honesto** | Acurácia de extração em documentos reais **não está publicada**: os documentos não podem sair da empresa e o golden set ainda não foi rotulado. O go-live foi validado em shadow mode com conferência humana |

## Dimensionamento

- **FlowSolar:** dos ~60 s, 25 s são a revisão por LLM, 8 s o DXF e o resto I/O. O cálculo é desprezível. Escala por concorrência de tarefas, que são independentes.
- **FlowProcess:**
  - cadência: ciclos de 15 min com lote de até 10 tarefas (~4–5 min por lote cheio);
  - lock com TTL contra execuções sobrepostas;
  - gargalos em ordem: Microsoft Graph → processamento serial (proposital) → rate limit da API.
- **FlowCraft:** um navegador e um job por instância, por design. Escala com mais instâncias particionadas por portal.

## Stack

**IA:** Claude API (Haiku, Sonnet; PDF e visão nativos), prompts e esquemas versionados, evals, custo por token
**Orquestração:** n8n (sub-workflows, contratos versionados, Data Tables como cache)
**Código:** JavaScript/Node, Python (FastAPI, Playwright, ezdxf, MSAL), Postgres
**Integrações:** Microsoft Graph (Planner, SharePoint, OneDrive), Slack, WhatsApp Cloud API
**Operação:** Docker, Caddy, VPS Linux, GitHub Actions

## O que eu faria diferente

- Montar o golden set **antes** do primeiro prompt.
- Usar saída estruturada desde a v1.
- Validar a assinatura do webhook desde o primeiro commit (no ZipZop isso ficou para antes do go-live).
