# Política de anonimização

O que foi removido ou generalizado em relação aos sistemas reais:

| Categoria | Tratamento |
|---|---|
| Nome da empresa, marca, domínios e URLs internas | Removidos |
| Nomes de clientes, integradores, procuradores e funcionários | Removidos |
| CPF, CNPJ, endereços, códigos de unidade consumidora | Nunca copiados; testes usam CPFs gerados com DV válido |
| Código | Reescrito e sanitizado a partir dos sistemas reais: preserva a lógica de engenharia, não configuração, tabelas comerciais, templates nem credenciais |
| IDs de workflows, planos, buckets, drives, pastas e credenciais | Removidos |
| Nomes de distribuidoras e conselhos profissionais | Generalizados ("distribuidora", "portal A/B") |
| Estrutura exata de pastas e regras comerciais específicas | Simplificadas |
| Métricas | Agregados (latência, tokens, custo médio) e estimativas de impacto (tempo antes/depois, horas liberadas, taxa de erro). Nenhum valor financeiro, nome ou documento de cliente |

Checagem antes de publicar:

```bash
grep -rniE "cpf\":\"[0-9]{11}|@|https?://|token|senha|password" . --include=*.md --include=*.js --include=*.mjs --include=*.jsonl
```
