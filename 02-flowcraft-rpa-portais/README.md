# FlowCraft: RPA para emissão de registros técnicos em portais governamentais

> **Papel:** concepção, arquitetura e implementação (backend, automação de navegador, integrações, deploy)
> **Stack:** Python 3.12 · FastAPI · Playwright · Microsoft Graph (Planner, SharePoint, OAuth device code via MSAL) · WhatsApp · Docker + Caddy · n8n
> **Status:** em produção; acionado pelo [FlowProcess](../01-flowprocess-agente-documental/) via API
> **Confidencialidade:** portais, clientes e credenciais aparecem de forma genérica. Este diretório traz **módulos reescritos e sanitizados** do sistema original, com testes próprios.

---

## 1. Problema

Cada projeto solar precisa de um registro de responsabilidade técnica (TRT/ART) emitido no portal do conselho profissional. O processo manual era:

1. pegar a tarefa na fila do Planner;
2. entrar no portal, passar pela verificação de humano e preencher dezenas de campos (contratante, endereço, coordenadas em GMS, potência);
3. anexar documentos, gerar o boleto e mandar ao financeiro;
4. dias depois, baixar o PDF emitido, arquivar na pasta do cliente e mover a tarefa.

## 2. Solução

Um **serviço com painel web e API**: cada rotina é um *job* disparado por uma pessoa no painel ou por outro sistema via API, com callback.

```mermaid
flowchart LR
  UI[Painel web] & N8N[n8n · FlowProcess] -->|POST /api/jobs/key?fila&callback| API[FastAPI]
  API --> R[Runner · thread única<br/>fila · cancelamento cooperativo]
  R --> PW[Playwright · 1 navegador]
  PW --> P[Portais A, B, C…]
  R --> G[Graph: Planner + SharePoint]
  R --> WA[WhatsApp → financeiro]
  PW -.desafio anti-bot.-> HC[Verificação humana remota<br/>link de uso único → clique repassado]
  R -->|resultado| N8N
```

| Grupo de jobs | O que fazem |
|---|---|
| Emissão (`fazer` → `attach`) | Preenche e deixa as abas abertas; o attach anexa, salva os boletos e move a tarefa. Duas fases para permitir conferência humana no meio |
| Coleta (`anexar`) | Baixa os registros emitidos, arquiva no SharePoint e move a tarefa |
| **Dry-run** (`preview_*`) | Lê a fila e mostra o que *seria* feito, sem abrir portal nem alterar nada |
| Reconciliação (`planner_*`) | Corrige o estado do Planner sem tocar nos portais |
| **Human-in-the-loop** (`fichas`) | Para o portal que bloqueia navegador automatizado: o robô monta a ficha, a pessoa emite, e o robô faz o resto |
| Operação | `self_test` (ambiente, login, cada portal com screenshot), `test_logins`, reenvio de boletos |

## 3. Decisões de engenharia

| Decisão | Motivo |
|---|---|
| **Runner em thread única** ([`flowcraft/runner.py`](flowcraft/runner.py)) | A API síncrona do Playwright fica presa à thread que abriu o navegador, e o `attach` reutiliza as abas do `fazer`. A UI e a API só enfileiram e leem o estado |
| **Painel recusa, API enfileira** | Pessoa clicando duas vezes recebe "ocupado"; o n8n entra na fila e recebe o resultado por **callback** (timeout de 30 s no request, job de minutos) |
| **Cancelamento cooperativo** | O job para no próximo ponto seguro, sem deixar formulário pela metade |
| **Nunca contornar a proteção anti-bot** ([`flowcraft/human_check.py`](flowcraft/human_check.py)) | O robô gera um link de **uso único e com prazo**, a pessoa vê a tela do navegador no celular e o toque dela vira o clique. O robô nunca clica sozinho no desafio |
| **Segredos fora do estado público** | `snapshot()` remove senhas e tokens e nunca expõe a URL de callback |
| **Device code (MSAL)** | Serviço headless numa VPS: login uma vez pelo celular, renovação em background |
| **Fila de reenvio de boletos** | WhatsApp desconectado não perde boleto: fica pendente até o reenvio |
| **Mesma base, dois alvos** | Painel web em Docker + Caddy na VPS e app desktop no escritório (para o portal que só aceita navegador local) |

## 4. Testes

**Neste repositório** (módulos sanitizados, `pytest`, 13 testes, sem flakiness em 15 execuções seguidas):

```bash
pip install pytest
```

```bash
python -m pytest tests
```

- runner: sucesso com callback; painel ocupado recusa e API enfileira; exceção no job não derruba o runner; cancelamento cooperativo; parâmetros obrigatórios; segredos fora do snapshot;
- verificação humana: clique só vale para o token certo, expira, sessão encerrada e coordenada fora da tela são recusadas;
- coordenadas: decimal ↔ GMS ida e volta, hemisférios, arredondamento que não gera "60 segundos".

**No sistema original** (não publicado): suíte `pytest` com 37 testes, incluindo:
- um fake da API de WhatsApp;
- testes da API web: autenticação, *path traversal* em screenshots, recusa de bind público sem senha;
- o fluxo de fichas com humano no loop;
- um teste e2e do painel.

## 5. Dimensionamento

- **Gargalo:** latência dos portais de terceiros, não CPU. Uma instância processa um job por vez, por design (um navegador, abas compartilhadas entre fases).
- **Escalar:** mais instâncias particionadas por portal ou responsável técnico (já suportado por configuração), não paralelismo dentro do mesmo navegador.
- **Recursos:** um navegador headless por instância; o navegador é fechado após um tempo ocioso para liberar memória.

## 6. Resultados

**Impacto no negócio** (estimativas internas; não verificáveis externamente):

| | Antes | Depois |
|---|---|---|
| Tempo diário na emissão de ART/TRT | 1–4 h/dia | **~5 min/dia** |
| Operação | automação local, frágil, só rodava ao apertar um botão | VPS, autônoma, sem retrabalho |
| Escala | n/a | >100 clientes atendidos desde o go-live (~2 semanas em produção) |

## 7. Lições

- Automação de portal de terceiros exige **observabilidade antes de features**: screenshot em erro, log sequencial e autoteste pagaram o custo de manutenção.
- Não brigar com proteção anti-bot. Desenhar o handoff humano foi mais barato e mais estável.
- O dry-run ("o que seria feito") foi o que fez a equipe confiar no robô.
