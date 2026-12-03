# Profiza — Plataforma SaaS para Restaurantes, Delivery e Comércio Conversacional

O **Profiza** é uma plataforma SaaS multi-tenant completa construída com **Next.js 16 (App Router)**, **React 19**, **TypeScript**, **Tailwind CSS v4**, **shadcn/ui**, **PostgreSQL** e **Prisma ORM**.

---

## Principais Módulos

- **Autenticação, Sessões & RBAC (`/login`, `/admin`)**: Cadastro com provisionamento de empresa/loja, login com bloqueio contra força bruta, sessões `HttpOnly` persistidas no PostgreSQL com gestão de dispositivos, recuperação/redefinição de senha, verificação de e-mail e 7 funções RBAC (`SUPER_ADMIN`, `OWNER`, `ADMIN`, `MANAGER`, `ATTENDANT`, `KITCHEN`, `FINANCE`) + permissões personalizadas por usuário.
- **Gestão de Pedidos (`/orders`)**: Fluxo completo de 8 status com máquina de estados validada no servidor, timeline/histórico auditado, baixa e estorno atômico de estoque no PostgreSQL, idempotência, edição, cancelamento, reabertura autorizada, atualização em tempo real (SSE) e impressão de comandas/recibos térmicos (80mm).
- **Painel da Cozinha — KDS (`/kitchen`)**: Fila sincronizada em tempo real via SSE, temporizador ao vivo por pedido, alerta visual de atraso, alerta sonoro (Web Audio API), ordenação por prioridade, modo tela cheia, impressão de comanda e histórico de concluídos.
- **Catálogo, Adicionais, Combos & Estoque (`/products`)**: Gestão completa de produtos, categorias, variantes, grupos de adicionais (mínimo/máximo/obrigatório), combos, upload validado de imagens, disponibilidade por canal e movimentações transacionais de estoque com alertas de estoque mínimo.
- **E-Cardápio Digital + WhatsApp Handoff (`/menu/[slug]` e `/menu-management`)**: Cardápio público mobile-first sem login, identidade visual configurável, carrinho persistido no servidor (preços e regras validados exclusivamente no backend), geração de referência criptograficamente segura (`PF-XXXXXX`), abertura do WhatsApp sem expor preços/dados pessoais na URL, preview mobile/desktop e QR Code.
- **WhatsApp Business Platform (`/whatsapp`)**: Integração preparada para a **Meta Cloud API** oficial com credenciais criptografadas (AES-256-GCM), validação `X-Hub-Signature-256`, deduplicação de webhooks, controle da janela de atendimento de 24h, templates aprovados, anexos de mídia, arquivamento, busca e chatbot automatizado de recuperação/confirmação do E-Cardápio + simulador QA/Sandbox.
- **Pagamentos & Financeiro (`/payments`)**: Arquitetura com adaptadores para **Mercado Pago**, **Pagar.me** e **Manual/Presencial** (Pix, Cartão, Dinheiro, Entrega/Retirada), idempotência, validação HMAC de webhooks, taxas, conciliação e estornos/reembolsos parciais ou totais.
- **CRM de Clientes & LGPD (`/customers`)**: Deduplicação automática por telefone normalizado, endereços, segmentação, tags, bloqueio, histórico de pedidos, ticket médio, exportação de dados do titular e anonimização conforme LGPD (Art. 18).
- **Relatórios & Dashboard (`/`, `/reports`)**: Indicadores 100% reais do PostgreSQL com filtros (`Hoje`, `Ontem`, `7 dias`, `30 dias`, `Este mês`, `Mês anterior`, `Personalizado`), comparação entre períodos, canais (incluindo `DIGITAL_MENU`), produtos mais vendidos, horários de pico, exportação CSV e PDF/Impressão.
- **Super Admin & Multi-Tenancy (`/admin`)**: Gestão global de empresas, planos/assinaturas (`STARTER`, `PRO`, `ENTERPRISE`), unidades/lojas, equipe, integrações e trilha de auditoria com isolamento estrito por `tenantId`.

---

## Requisitos de Ambiente

- **Node.js** 20+ (testado com Node 26)
- **PostgreSQL** 15+ (local via Docker Compose, instalação nativa, Supabase ou Neon)

---

## Instalação e Execução Local

### 1. Instalar dependências

```bash
npm install
```

### 2. Configurar variáveis de ambiente

Copie `.env.example` para `.env`:

```bash
cp .env.example .env
```

Preencha `DATABASE_URL` e `DIRECT_URL` apontando para seu PostgreSQL e gere segredos fortes (`openssl rand -hex 32`) para `SESSION_SECRET` e `ENCRYPTION_KEY`.

### 3. Subir PostgreSQL localmente (via Docker Compose)

```bash
docker compose up -d
```

> Caso utilize **Supabase**, **Neon** ou **PostgreSQL gerenciado**, configure `DATABASE_URL` (pooler) e `DIRECT_URL` (conexão direta) no `.env`.

### 4. Aplicar Migrations e Seed do PostgreSQL

```bash
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
npm run db:check
```

Credenciais criadas pelo seed de desenvolvimento (senha padrão: `Profiza@123`):

| Perfil | E-mail | Empresa |
| --- | --- | --- |
| Super Admin | `admin@profiza.com.br` | Urban Table + Bistrô Paulista |
| Proprietário | `proprietario@urbantable.com.br` | Urban Table |
| Gerente | `gerente@urbantable.com.br` | Urban Table |
| Atendente | `atendente@urbantable.com.br` | Urban Table |
| Cozinha (KDS) | `cozinha@urbantable.com.br` | Urban Table |
| Financeiro | `financeiro@urbantable.com.br` | Urban Table |
| Proprietário (Tenant 2) | `beatriz@bistropaulista.com.br` | Bistrô Paulista |

### 5. Executar em desenvolvimento

```bash
npm run dev
```

Acesse:
- Painel Administrativo: `http://localhost:3000/login`
- E-Cardápio Público (Urban Table): `http://localhost:3000/menu/urban-table`
- E-Cardápio Público (Bistrô Paulista): `http://localhost:3000/menu/bistro-paulista`
- Healthcheck PostgreSQL: `http://localhost:3000/api/health`

---

## Produção

```bash
npm run db:migrate:deploy
npm run build
npm run start
```

---

## Testes e Verificação de Qualidade

```bash
npm run typecheck   # Verificação TypeScript estrita
npm run lint        # ESLint (Next.js Core Web Vitals + TS)
npm test            # Testes unitários, segurança e integração PostgreSQL
npm run build       # Build de produção Next.js 16 + Prisma Generate
```

---

## Credenciais Externas Necessárias para Ativar Integrações

| Integração | Variáveis / Campos | Endpoint de Webhook |
| --- | --- | --- |
| **PostgreSQL** | `DATABASE_URL`, `DIRECT_URL` | — |
| **WhatsApp Business (Meta Cloud API)** | `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` (ou via Admin > Integrações) | `GET/POST /api/webhooks/whatsapp/meta` |
| **Mercado Pago** | `MERCADO_PAGO_ACCESS_TOKEN`, `MERCADO_PAGO_PUBLIC_KEY`, `MERCADO_PAGO_WEBHOOK_SECRET` (ou via Admin > Integrações) | `POST /api/webhooks/payments/mercado_pago` |
| **Pagar.me** | `PAGARME_SECRET_KEY`, `PAGARME_PUBLIC_KEY`, `PAGARME_WEBHOOK_SECRET` (ou via Admin > Integrações) | `POST /api/webhooks/payments/pagarme` |
| **SMTP (E-mail transacional)** | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | — |

---

## Documentação Complementar

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Arquitetura técnica, segurança, multi-tenancy e banco PostgreSQL/Prisma.
- [docs/API_REFERENCE.md](docs/API_REFERENCE.md) — Referência completa dos endpoints REST, webhooks e SSE.
