# Arquitetura Técnica — Profiza SaaS

## 1. Visão Geral da Stack

- **Framework**: Next.js 16.4.6 (App Router, Turbopack, `proxy.ts`, Cache Components)
- **UI**: React 19, TypeScript 5, Tailwind CSS v4, shadcn/ui (`@base-ui/react`), Lucide Icons, Recharts, Sonner
- **Banco de Dados (Obrigatório)**: PostgreSQL 15+ via **Prisma ORM 6** (`@prisma/client`, `pg`)
- **Validação**: Zod v4 em todos os Route Handlers
- **Tempo Real**: Server-Sent Events (`/api/events`) com isolamento por `tenantId`, heartbeat e reconexão via `Last-Event-ID`
- **Testes**: Node native test runner (`node:test`) + TypeScript

## 2. Arquitetura em Camadas

1. **Fronteira HTTP (`proxy.ts` + `app/api/**/route.ts`)**:
   - `proxy.ts` aplica headers de segurança, CORS controlado e redirecionamento otimista para `/login` em rotas protegidas.
   - Route Handlers validam origem (`validateOriginForMutation`), autenticam sessão no PostgreSQL (`requireAuth`), aplicam RBAC (`requirePermission` / `requireSuperAdmin`), validam payload com Zod e delegam à camada de serviços.
2. **Camada de Domínio (`lib/services/*.ts`)**:
   - Regras de negócio encapsuladas e reutilizáveis (`auth`, `orders`, `catalog`, `customers`, `payments`, `whatsapp`, `menu`, `reports`, `admin`, `audit`).
   - Isolamento multi-tenant obrigatório: toda consulta e mutação filtra explicitamente por `tenantId` vindo da sessão autenticada (nunca confiado do corpo da requisição).
3. **Camada de Persistência (`lib/prisma.ts`, `prisma/schema.prisma`, `prisma/migrations/`)**:
   - 35 modelos normalizados com chaves estrangeiras, índices compostos `(tenant_id, ...)`, constraints `CHECK` no PostgreSQL (Migration 002) e colunas financeiras `DECIMAL(12,2)`.
   - Operações monetárias usam aritmética exata em centavos inteiros (`decimalToCents` / `centsToDecimal`).
   - Transações ACID (`prisma.$transaction`) para criação de pedidos + baixa condicional de estoque (`stockQty: { gte: qty }`), cancelamento + devolução de estoque, confirmação de pagamentos e anonimização LGPD.

## 3. Segurança e Conformidade (LGPD)

- **Senhas**: `scrypt` com salt aleatório de 16 bytes e comparação `timingSafeEqual`.
- **Segredos e Dados Sensíveis**: Credenciais de WhatsApp, Mercado Pago, Pagar.me e CPF criptografados em repouso com **AES-256-GCM** (`lib/security/crypto.ts`).
- **Sessões**: Tokens aleatórios de 32 bytes armazenados apenas como hash SHA-256 na tabela `sessions`, cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção.
- **Proteção contra Força Bruta**: Rate limiting em memória por IP/e-mail + bloqueio temporário após 5 tentativas inválidas (`lockedUntil`).
- **Webhooks**: Validação criptográfica obrigatória de assinatura HMAC-SHA256 (`X-Hub-Signature-256` / `x-signature`) + deduplicação via tabela `webhook_events`.
- **Uploads**: Verificação de tamanho (5MB), MIME permitido e magic bytes antes de persistir em `public/uploads/<tenantId>/`.
- **Logs Seguros**: `lib/logger.ts` mascara automaticamente chaves sensíveis (`password`, `token`, `secret`, `cpf`, `authorization`, `cookie`).
- **LGPD**: Exportação estruturada dos dados do titular (`GET /api/customers/[id]/lgpd`) e anonimização irreversível mantendo integridade fiscal (`POST /api/customers/[id]/lgpd`).
