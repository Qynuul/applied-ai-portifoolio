# Case Study: robô RPA para emissão de registros técnicos em portais governamentais

> **Papel:** concepção, arquitetura e implementação (backend, automação de navegador, integrações)
> **Stack:** Python · FastAPI · Playwright (Firefox headless) · Microsoft Graph (Planner, SharePoint, OAuth device code) · WhatsApp · n8n (orquestração) · VPS Linux
> **Status:** em produção; integrado ao [agente documental](../01-agente-documental-ia/)
> **Confidencialidade:** nomes de portais, clientes, integradores e credenciais removidos. Os conselhos profissionais aparecem de forma genérica ("portal A", "portal B").

---

## 1. Problema

Cada projeto solar precisa de um registro de responsabilidade técnica (TRT/ART) emitido no portal do conselho profissional do responsável técnico. O processo manual era:

1. pegar a tarefa na fila "FAZER" do Planner;
2. entrar no portal (com captcha), preencher dezenas de campos (contratante, endereço, coordenadas, potência);
3. anexar documentos, gerar o boleto e mandá-lo ao financeiro;
4. dias depois, com o boleto pago, baixar o PDF emitido, salvar na pasta do cliente no SharePoint e mover a tarefa.

São horas de digitação repetitiva por semana, com erro de transcrição e boleto esquecido.

## 2. Solução

Um **serviço de automação com painel web e API**. Cada rotina é um *job* idempotente. Pode ser disparada por uma pessoa no painel ou por outro sistema (o agente documental) via API com callback.

```mermaid
flowchart LR
  subgraph Clientes
    UI[Painel web<br/>operador]
    N8N[n8n / agente documental]
  end
  UI & N8N -->|POST /api/jobs/{key}?fila&callback| API[FastAPI<br/>fila single-flight]
  API --> W[Worker<br/>Playwright headless]
  W -->|lê fila / move tarefa| G[Microsoft Graph<br/>Planner + SharePoint]
  W --> P[Portais dos conselhos]
  W -->|boleto| WA[WhatsApp → financeiro]
  W -->|desafio/captcha| HC[human_check<br/>link com token → tela + clique]
  P -.bloqueia automação.-> F[Fichas para emissão manual<br/>human-in-the-loop]
  API -->|callback| N8N
```

### Catálogo de jobs (resumido)

| Grupo | Jobs | Notas |
|---|---|---|
| Emissão | `fazer`, `attach`, `carga`, `attach_carga` | `fazer` preenche e deixa as abas abertas; `attach` anexa, salva boletos e atualiza o Planner. Divisão em duas fases para permitir conferência humana no meio |
| Coleta | `anexar` | Baixa os registros emitidos, salva no SharePoint e move a tarefa |
| Dry-run | `preview_fazer`, `preview_anexar` | Mostra o que *seria* feito, sem abrir portal nem alterar nada |
| Só sistema de tarefas | `planner_fazer`, `planner_anexar` | Reconciliação de estado sem tocar nos portais |
| Human-in-the-loop | `fichas_*` | Para o portal que bloqueia navegador automatizado: o robô monta a ficha, uma pessoa emite no próprio navegador, marca como feita, e o robô faz o resto (PDF, boleto, Planner) |
| Operação | `self_test`, `test_logins`, `whatsapp_test`, `whatsapp_flush`, `close_browser` | Smoke tests e recuperação |

## 3. Decisões de engenharia

| Decisão | Motivo |
|---|---|
| **Fila single-flight** (`busy` + `queued`) | Uma única sessão de navegador por instância. Evita dois jobs disputando as mesmas abas e as mesmas tarefas |
| **Jobs assíncronos com `callback`** | O n8n dispara e segue (timeout de 30 s no request), e o resultado volta por webhook. Desacopla a latência do portal (minutos) da do orquestrador |
| **Fases separadas (fazer → attach)** | O portal mantém estado na aba; separar permite retomar o attach sem refazer o preenchimento, e dá um ponto de conferência humana |
| **Fallback humano para anti-bot** | Um portal bloqueia automação no login. Em vez de tentar contornar a proteção, o robô prepara tudo e uma pessoa faz só o passo bloqueado |
| **Captcha/desafio com humano remoto** | `human_check`: o robô gera um link com token, o operador vê a tela (`tela.png`) e clica (`/clique`). O clique é repassado ao navegador headless, sem acesso ao servidor |
| **Auth Microsoft por device code** | Serviço headless numa VPS: o login é feito uma vez pelo celular e o token renovado em background; sem senha em disco |
| **Multi-instância por configuração** | Rotinas que exigem outro ambiente ficam marcadas `applicable=false` com o motivo, e a API recusa com mensagem clara em vez de falhar no meio |
| **Fila de reenvio de boletos** | WhatsApp desconectado não perde boleto: ele fica pendente e o `whatsapp_flush` reenvia |
| **Log incremental por sequência** (`/api/logs?since=`) | O painel faz polling barato e retoma do ponto exato após reconexão |
| **Screenshots em toda etapa crítica** | Diagnóstico de falha em portal de terceiros, que muda sem aviso |

## 4. Testes e confiabilidade

O que existe hoje:

- **`self_test`:** valida variáveis de ambiente, login Microsoft, conversor de PDF e abre cada portal com screenshot. É o *smoke test* de deploy e o primeiro passo do runbook.
- **`test_logins`:** login e logout em cada portal sem preencher nada. Detecta senha expirada ou mudança de tela antes do job real.
- **Dry-runs (`preview_*`):** mostram a fila e os dados que seriam usados (potência, coordenadas) para conferência antes da execução.
- **Estado observável:** `/api/status` expõe fase, progresso, contagem `ok/error/skipped` e a lista de **problemas** da última execução. O painel tem uma aba só para isso.
- **Integração ponta a ponta:** o agente documental dispara o `fazer` com `callback`, e o resultado volta ao Planner e ao Slack ([DOC_70](../01-agente-documental-ia/)).

Próximos passos (para fechar a pirâmide de testes):

- testes de contrato dos parsers do Planner (título → campos) com fixtures sintéticas;
- *page objects* do Playwright com testes contra HTML salvo dos portais (snapshot), para detectar mudança de layout em CI e não em produção;
- traces do Playwright ligados só em falha.

## 5. Dimensionamento

- **Gargalo:** latência e limites dos portais de terceiros, não CPU. Uma instância processa um job por vez.
- **Escalar:** mais instâncias, com particionamento por portal ou responsável técnico (já suportado por configuração), em vez de paralelismo dentro do mesmo navegador.
- **Recursos:** um Firefox headless por instância numa VPS pequena; o navegador é fechado ao fim do ciclo (`close_browser`) para liberar memória.
- *(preencher: jobs/semana, tempo médio por TRT manual × robô, taxa de sucesso por portal)*

## 6. Resultados

- Emissão, anexação, cobrança e arquivamento automatizados de ponta a ponta para os portais que permitem automação.
- Para o portal que bloqueia automação, o trabalho humano caiu para o único passo bloqueado.
- O agente documental aciona a emissão sozinho quando detecta TRT faltando.
- *(preencher com métricas do time: horas/semana, erros de digitação evitados, boletos perdidos → 0)*

## 7. Lições

- Automação de portal de terceiros exige **observabilidade antes de features**: screenshot, log sequencial e autoteste pagaram o custo de manutenção.
- Não brigar com proteção anti-bot. Desenhar o handoff humano ficou mais barato e mais estável.
- Separar "o que seria feito" (preview) de "fazer" gera confiança do time para adotar a automação.
