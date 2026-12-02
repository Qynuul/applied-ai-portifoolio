# Case Study: orquestração do ciclo de vida de projetos fotovoltaicos

> **Papel:** arquitetura e implementação dos workflows
> **Stack:** n8n · Microsoft Planner · SharePoint (Microsoft Graph) · JavaScript
> **Status:** em produção (orquestrador v2, módulos v2.2)
> **Confidencialidade:** estrutura de pastas, etapas internas e IDs foram generalizados.

> ⚠️ **Rascunho:** os números e alguns detalhes internos abaixo estão marcados para completar.

---

## 1. Problema

Um projeto de usina solar passa por várias etapas (cadastro, documentação, projeto elétrico, homologação, vistoria, conexão), cada uma com responsável, prazo e um conjunto de documentos. O controle era manual: cartões movidos à mão no Planner e documentos copiados entre pastas. O resultado eram cartões parados sem dono, documentos na versão errada e nenhuma visão de gargalo.

## 2. Solução

Três workflows com responsabilidades separadas:

```mermaid
flowchart LR
  E[Evento no Planner<br/>tarefa criada/movida] --> PL[Planner – Fluxo v2.2<br/>máquina de estados das etapas]
  PL --> ORQ[Orquestrador – Planta FV v2<br/>regras por etapa]
  ORQ --> DOC[Módulo Documentos v2.2<br/>organiza e publica no SharePoint]
  DOC --> SP[(SharePoint<br/>pasta do projeto)]
```

| Componente | Responsabilidade |
|---|---|
| **Planner – Fluxo** (gatilho) | Detecta a mudança de etapa e move a tarefa entre colunas segundo uma **máquina de estados**: só transições válidas, e cada transição tem pré-condições |
| **Orquestrador – Planta FV** | Coordena o projeto: decide o que cada etapa exige e chama os módulos |
| **Módulo Documentos** | Cria e mantém a árvore de pastas padrão do projeto no SharePoint e publica os documentos da etapa |

## 3. Decisões de engenharia

- **Módulos reutilizáveis via sub-workflow:** o módulo de documentos também serve ao agente documental. Cada módulo tem contrato de entrada e saída e versão própria.
- **Máquina de estados explícita** em vez de "qualquer coluna para qualquer coluna": transição inválida é recusada e registrada.
- **Idempotência:** reprocessar o mesmo evento não duplica pasta nem documento (procura antes de criar).
- **Versionamento semântico dos workflows** (v2 → v2.2), com mudanças incrementais sem parar a operação.

## 4. Testes e operação

- Execução manual com dados de teste antes de publicar cada versão; histórico de versões no n8n para rollback.
- *(completar: casos de teste das transições de estado, como transição inválida, evento duplicado e pasta já existente)*

## 5. Dimensionamento

- Orientado a evento: o custo é proporcional ao número de movimentações de cartão, não ao tamanho do portfólio.
- O limite prático é o throttling do Microsoft Graph; mitigado com retry e backoff.
- *(completar: projetos ativos, eventos/dia, tempo médio por transição)*

## 6. Resultados

- *(completar: redução de cartões parados, tempo médio por etapa, padronização de pastas)*
