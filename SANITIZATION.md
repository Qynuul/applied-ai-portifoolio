# Política de anonimização

O que foi removido ou generalizado em relação aos sistemas reais:

| Categoria | Tratamento |
|---|---|
| Nome da empresa, marca, domínios e URLs internas | Removidos |
| Nomes de clientes, integradores, procuradores e funcionários | Removidos |
| CPF, CNPJ, endereços, códigos de unidade consumidora | Nunca copiados; testes usam CPFs gerados com DV válido |
| IDs de workflows, planos, buckets, drives, pastas e credenciais | Removidos |
| Nomes de distribuidoras e conselhos profissionais | Generalizados ("distribuidora", "portal A/B") |
| Estrutura exata de pastas e regras comerciais específicas | Simplificadas |
| Código | Reescrito/sanitizado a partir do original; preserva a lógica de engenharia, não a configuração |
| Métricas | Apenas agregados (latência, tokens, custo médio), sem volume de negócio |

Checagem antes de publicar:

```bash
grep -rniE "cpf\":\"[0-9]{11}|@|https?://|token|senha|password" . --include=*.md --include=*.js --include=*.mjs --include=*.jsonl
```
