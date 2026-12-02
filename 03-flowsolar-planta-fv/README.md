# FlowSolar: da tarefa no Planner à planta elétrica DXF em ~1 minuto

> **Papel:** concepção, engenharia elétrica aplicada ao código, implementação e operação
> **Stack:** n8n · Claude (Haiku 5.5 + Sonnet 5.5) · JavaScript · Python + ezdxf · Microsoft Graph (Planner, SharePoint) · n8n Data Tables (cache)
> **Status:** em produção
> **Confidencialidade:** templates, tabelas de distribuidoras, nomes e IDs removidos. Os equipamentos dos testes são fictícios.

---

## 1. Problema

Todo projeto de micro ou minigeração solar precisa de uma **planta unifilar ou trifilar** para a distribuidora. Um projetista lia o pedido e os datasheets, calculava o arranjo de strings, as proteções CC/CA e os condutores, abria o CAD e preenchia dezenas de campos do carimbo e do diagrama. A equipe estima **~25 min por planta**, com risco de transcrição (modelo errado, corrente de disjuntor trocada) e de cálculo (Voc a frio acima do limite do inversor).

## 2. Resultado

| | Antes | Depois |
|---|---|---|
| Tempo por planta | ~25 min (estimativa da equipe) | **53–69 s** de ponta a ponta (medido, n=8 execuções de produção) |
| Custo de IA por planta | n/a | **≈ US$ 0,045** (medido: Sonnet 4,5k tokens de entrada / 3,5k de saída; Haiku 0,7k / 0,7k) |
| Cálculo elétrico | manual | determinístico, **90 ms**, com verificações por gravidade |
| Desenho | redigitado no CAD | template DXF preenchido; geometria comprovadamente intacta |

**Impacto no negócio** (estimativas internas; não verificáveis externamente):

- ~**80 h/mês por funcionário** liberadas (os engenheiros gastavam ~80% do tempo em plantas); a diretoria realocou essas horas para outras atividades.
- Erros de dimensionamento, de leitura de datasheet e de dados incompletos no memorial que passavam para a engenharia: **eliminados**.
- 38 projetos acima de 70 kWp aprovados na versão final em ~1 semana no ar (~100 clientes contando testes e versões anteriores). Todos os engenheiros usam.

Onde vão os ~60 s (execução típica): revisão técnica por LLM **25 s** · preenchimento do DXF **7,9 s** · interpretação do pedido (Haiku) **3,7 s** · dimensionamento **0,09 s** · o restante é I/O com SharePoint e Planner.

## 3. Arquitetura

```mermaid
flowchart LR
  T[Agendador horário<br/>tarefas em PLANTAS] --> PF[Planner Fluxo<br/>parse da descrição · validação cadastral<br/>enquadramento na distribuidora · escolha do template]
  PF --> MD[Módulo Documentos<br/>inventário da pasta · leitura de datasheets por LLM<br/>validação física · cache por modelo]
  MD --> PF
  PF -->|briefing (contrato versionado)| ORQ[Orquestrador FlowSolar]
  ORQ --> H[Haiku: interpretar texto livre do cliente]
  ORQ --> D[Dimensionamento<br/>determinístico]
  D --> S[Sonnet: revisor técnico<br/>não recalcula; aponta riscos]
  S --> F[Preencher DXF<br/>Python + ezdxf]
  F --> SP[(SharePoint<br/>planta + CSV + auditoria)]
  ORQ --> PF
  PF -->|resumo curto| CH[Chat da tarefa no Planner]
```

**Divisão de responsabilidades, que é o ponto central do projeto:**

| Etapa | Quem faz | Por quê |
|---|---|---|
| Ler o texto livre do cliente ("inversor na garagem") | **Haiku** | Tarefa simples de NLU, barata |
| Ler o datasheet (PDF de 2 a 10 páginas, várias colunas de potência) | **Sonnet**, uma vez por modelo, com cache | Precisa achar a coluna certa; resultado reutilizado em todos os projetos com o mesmo equipamento |
| Conferir o que a IA leu | **Código** (validação física) | Vmp×Imp ≈ Pmax, Voc > Vmp, Isc > Imp, coeficiente em %/°C, coluna de potência certa |
| Calcular strings, proteções e cabos | **Código** | Engenharia elétrica tem resposta certa; precisa ser reproduzível e auditável |
| Revisar o projeto | **Sonnet**, como revisor | Cruza pedido × enquadramento × equipamentos × cálculo e aponta inconsistências. **Proibido recalcular** |
| Desenhar | **Código** (ezdxf) | Só troca texto; geometria verificada |

## 4. Engenharia

### 4.1 Dimensionamento ([`src/sizing.js`](src/sizing.js))

- Tensões nas temperaturas extremas da célula (10 °C e 70 °C) com os coeficientes do datasheet; premissas padrão só quando ausentes, e registradas em `premissas_usadas`.
- **Busca exaustiva do arranjo de strings** por inversor:
  - restrições duras: Voc a frio ≤ tensão CC máxima; Vmp a quente ≥ mínimo do MPPT; entradas físicas e Isc por MPPT;
  - nota lexicográfica: strings iguais > sem *clipping* > menor carga por MPPT > menos strings.
- Divisão dos módulos entre vários inversores pelo método dos maiores restos, ponderado pela potência CA.
- Proteções:
  - fusível gPV ≥ 1,5 × Isc quando há 3 ou mais strings em paralelo;
  - DPS CC por Ucpv;
  - disjuntor CA ≥ 1,25 × I de saída;
  - condutor pela tabela da NBR 5410 (método B1) e PE pela regra da norma.
- Cada verificação tem `gravidade`: alta reprova; média ou alerta vira "com_alertas". O resultado sai sempre marcado como **preliminar**, sujeito à ART do responsável técnico.

### 4.2 Leitura de datasheets com LLM + validação física ([`src/datasheet_validation.js`](src/datasheet_validation.js))

- O prompt fixa o modelo e a potência pedidos ("use SOMENTE a coluna do modelo pedido") e exige `modelo_encontrado`.
- O código rejeita leitura fisicamente impossível ou da coluna errada (potência diferente da do projeto acima de 1%).
- Normalização de unidade: coeficiente em fração ou em mV/°C vira %/°C; potência em W vira kW.
- **Cache** por (tipo, marca, modelo): o datasheet só é lido de novo se mudar. O custo de leitura é amortizado entre projetos.
- PDF com texto vai como **texto** (fração do custo); PDF escaneado vai como **imagem**.

### 4.3 Revisor técnico com LLM ([`src/review.js`](src/review.js))

- Contrato JSON: `parecer`, `inconsistencias[{gravidade}]`, `notas_planta` (no máximo 8), `perguntas_ao_cliente`.
- Falha ou resposta fora do contrato → `nao_revisado` e revisão manual. **O fluxo nunca trava por causa da IA.**
- Parecer desconhecido nunca vira "aprovado". *(Nesta versão pública, também rebaixo "aprovado" quando há inconsistência alta.)*

### 4.4 Planta DXF com garantia de integridade ([`src/dxf_fill.py`](src/dxf_fill.py))

- Substitui `{{CAMPO}}` em TEXT, MTEXT (com escape) e atributos de bloco.
- Obrigatório vazio → **não gera**. Opcional vazio → "-" e aviso.
- Pós-condições verificadas:
  - nenhum marcador sobrando;
  - `audit()` limpo;
  - **relendo o DXF gerado, o mapa handle → tipo das entidades é idêntico ao do template** (na execução medida: 756 entidades gráficas, 33 marcadores).
- Compara o arranjo **desenhado** no template com o **calculado** e avisa o engenheiro se diferem.

### 4.5 Operação

- **Idempotência:** assinatura dos dados de entrada. Mesma assinatura, revisão concluída e planta salva → não refaz (economiza IA e não duplica aviso no Planner).
- **Contratos versionados** entre módulos (`documentos.consulta/1`, `documentos.resultado/1`) e versão do orquestrador gravada na auditoria.
- **Privacidade:** a consulta ao módulo de documentos e o prompt do revisor não levam CPF, endereço nem texto livre desnecessário.
- **Auditoria:** CSV `TAG;VALOR` e JSON de auditoria salvos junto da planta, na pasta do cliente.

## 5. Testes

```bash
npm test                 # 21 testes (dimensionamento, validação física, revisor)
```

```bash
python -m pytest tests   # 8 testes (DXF: preenchimento, geometria intacta, obrigatórios, MTEXT, arranjo)
```

Destaques:
- nenhuma string ultrapassa a tensão CC máxima a frio, numa varredura de quantidades;
- inversor trifásico em cliente monofásico reprova;
- disjuntor e cabo coerentes (Iz ≥ In);
- IA lendo a coluna errada do datasheet é bloqueada;
- a geometria do DXF é idêntica antes e depois;
- campo obrigatório vazio impede a geração.

## 6. Limites conhecidos

- Arranjo automático só para um modelo de módulo por projeto (com dois modelos, o sistema avisa e o arranjo é manual).
- O template tem um arranjo desenhado fixo. Quando o cálculo diverge, a planta sai com aviso e o engenheiro ajusta o desenho.
- Ainda não há um conjunto rotulado para medir a qualidade da revisão por LLM. Hoje ela é **consultiva**: nada é decidido por ela.
