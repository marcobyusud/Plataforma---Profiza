# Guia de Implantação em Produção — Profiza (Supabase + Railway)

Este documento descreve o passo a passo completo para colocar o **Profiza** em produção usando **Supabase** (PostgreSQL + RLS + Storage) e **Railway** (container Docker standalone + migrações automáticas + Redis opcional).

---

## 1. Preparação do Banco de Dados no Supabase

1. Crie um novo projeto no [Supabase](https://supabase.com/dashboard) na região mais próxima dos seus clientes (ex.: **South America — São Paulo / `sa-east-1`**).
2. Em **Project Settings → Database → Connection string (URI)**, copie as **duas** strings de conexão:
   - **Transaction Pooler (porta `6543`)** → use em `DATABASE_URL` adicionando `&pgbouncer=true&sslmode=require`:
     ```env
     DATABASE_URL="postgresql://postgres.<PROJECT-REF>:<SENHA>@aws-0-sa-east-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require"
     ```
   - **Direct Connection (porta `5432`)** → use em `DIRECT_URL` adicionando `?sslmode=require`:
     ```env
     DIRECT_URL="postgresql://postgres:<SENHA>@db.<PROJECT-REF>.supabase.co:5432/postgres?sslmode=require"
     ```
   > **Importante:** O Prisma usa `DATABASE_URL` nas consultas em runtime (compatível com o pooler PgBouncer) e `DIRECT_URL` exclusivamente nas migrações (`prisma migrate deploy`) e scripts de backup.

3. **Row-Level Security (RLS) já incluído nas migrações:**
   - A migration `20261203000000_rls_indexes_and_hardening` ativa `ROW LEVEL SECURITY` em todas as 23 tabelas multi-tenant com políticas `tenant_isolation_policy` baseadas em `current_setting('app.current_tenant_id', true)`.
   - Isso impede que credenciais públicas (`anon`/`authenticated`) da API REST/PostgREST do Supabase leiam dados entre tenants, enquanto a conexão server-side do Prisma continua operando normalmente e pode escopar transações via `withTenantRls(tenantId, fn)`.

---

## 2. Compressão de Mídia em Base64 (Padrão) ou Supabase Storage (Opcional)

Por padrão (`STORAGE_DRIVER=base64`), **todas as fotos e anexos enviados no sistema**:
- São pré-comprimidos no navegador (`Canvas → WebP`) antes do envio.
- Passam por redimensionamento e compressão no servidor via **`sharp`** (conversão para **WebP otimizado** sem metadados EXIF, reduzindo fotos em até **70–95%**).
- São convertidos para **Base64 Data URI** (`data:image/webp;base64,...`) e salvos diretamente nas colunas `TEXT` do PostgreSQL no Supabase — eliminando qualquer dependência de disco local na Railway e dispensando a criação de buckets.
- No envio de mídias pela **WhatsApp Cloud API (Meta)**, o backend faz upload automático do binário decodificado para o endpoint `/media` da Meta antes de enviar a mensagem.

*(Opcional)* Caso deseje armazenar arquivos comprimidos em buckets do **Supabase Storage** em vez de Base64 no banco, defina `STORAGE_DRIVER=supabase`, crie os buckets `profiza-public` (público) e `profiza-private` (privado) e informe `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`.

---

## 3. Configuração do Serviço na Railway

O repositório já contém:
- `Dockerfile` (multi-stage Node 20 Alpine, non-root, Next.js `output: "standalone"`, Prisma CLI embutido)
- `railway.json` (configura build via Dockerfile, `preDeployCommand` com `prisma migrate deploy` e healthcheck em `/api/health/live`)

### Passo a passo na Railway

1. Crie um novo projeto na [Railway](https://railway.app) conectado ao seu repositório Git.
2. Railway detectará automaticamente `railway.json` e `Dockerfile`.
3. No serviço web, abra **Variables** e cadastre as variáveis obrigatórias:

| Variável | Exemplo / Como gerar | Obrigatória |
|---|---|---|
| `NODE_ENV` | `production` | Sim |
| `DATABASE_URL` | URI do Supabase Pooler (`:6543?pgbouncer=true&sslmode=require`) | Sim |
| `DIRECT_URL` | URI do Supabase Direct (`:5432?sslmode=require`) | Sim |
| `ENCRYPTION_KEY` | `openssl rand -hex 32` (exatamente 64 caracteres hex) | **Sim (obrigatória)** |
| `SESSION_SECRET` | `openssl rand -hex 32` | Sim |
| `INTERNAL_API_SECRET` | `openssl rand -hex 32` | Sim |
| `NEXT_PUBLIC_APP_URL` | `https://app.seudominio.com.br` | Sim |
| `CORS_ALLOWED_ORIGINS` | `https://app.seudominio.com.br` | Sim |
| `TRUST_PROXY` | `true` | Sim |
| `SUPABASE_URL` | `https://<PROJECT-REF>.supabase.co` | Recomendado |
| `SUPABASE_SERVICE_ROLE_KEY` | Chave `service_role` do Supabase | Recomendado |
| `RESEND_API_KEY` | Chave da API Resend (ou `SMTP_*`) | Recomendado |
| `SMTP_FROM` | `Profiza <no-reply@seudominio.com.br>` | Recomendado |
| `REDIS_URL` | Referência `${{Redis.REDIS_URL}}` (opcional) | Se >1 réplica |

4. *(Opcional — Escala Horizontal)* Adicione um serviço **Redis** na Railway e vincule `REDIS_URL=${{Redis.REDIS_URL}}` no serviço web. O Profiza sincronizará automaticamente eventos SSE (Cozinha/Pedidos/WhatsApp) entre réplicas via Redis Pub/Sub e aplicará rate limiting distribuído.
5. Em **Settings → Networking**, gere o domínio público da Railway ou aponte seu domínio customizado (HTTPS automático).
6. Faça o deploy! A Railway executará automaticamente:
   - Build da imagem Docker (`prisma generate && next build`)
   - `preDeployCommand`: `./node_modules/.bin/prisma migrate deploy` (aplica todas as migrations no Supabase via `DIRECT_URL`)
   - Inicialização de `node server.js`
   - Verificação de saúde em `GET /api/health/live`

---

## 4. Verificação Pós-Deploy

Após o deploy concluir:

1. **Liveness:** `GET https://seu-dominio/api/health/live` → deve retornar `200 { "status": "alive" }`.
2. **Readiness:** `GET https://seu-dominio/api/health/ready` → deve retornar `200 { "status": "ready" }` com `database.ok: true`, `storage.provider: "supabase"` e `env.ok: true`.
3. **Primeiro acesso em produção:**
   - Acesse `/login` e crie a conta da empresa pela aba **Criar empresa** (ou execute o seed em ambiente de homologação com `ALLOW_PROD_SEED=true` somente se desejar dados de demonstração).
   - O `seed.ts` é bloqueado automaticamente em `NODE_ENV=production` para evitar contas demo acidentais.

---

## 5. Configuração de Webhooks Externos

Após publicar seu domínio HTTPS:

- **WhatsApp Business (Meta Cloud API):**
  - Callback URL: `https://seu-dominio/api/webhooks/whatsapp/meta`
  - Verify Token: o mesmo token cadastrado em **WhatsApp → Meta API** (ou `WHATSAPP_VERIFY_TOKEN`)
  - App Secret: obrigatório em produção para validação HMAC-SHA256 (`X-Hub-Signature-256`)
- **Mercado Pago:**
  - Webhook URL: `https://seu-dominio/api/webhooks/payments/mercado_pago`
  - Secret de assinatura: cadastre em **Admin → Integrações → Mercado Pago** para validar o header `x-signature`
- **Pagar.me:**
  - Webhook URL: `https://seu-dominio/api/webhooks/payments/pagarme`
  - Secret de assinatura: cadastre em **Admin → Integrações → Pagar.me**

---

## 6. Rotinas de Operação (Limpeza & Backup)

- **Limpeza periódica (Cron na Railway):**
  - Crie um serviço Cron na Railway executando diariamente (`0 4 * * *`) o comando:
    ```bash
    npm run db:cleanup
    ```
  - Remove sessões expiradas/revogadas, tokens antigos de redefinição/verificação, carrinhos abandonados e webhooks processados com mais de 90 dias.
- **Backup & Restore:**
  - Além dos backups automáticos (PITR) do Supabase, você pode gerar backups lógicos portáveis usando:
    ```bash
    DIRECT_URL="postgresql://..." ./scripts/backup-db.sh ./backups
    ```
  - E restaurar em homologação/DR com:
    ```bash
    CONFIRM_RESTORE=YES DIRECT_URL="postgresql://..." ./scripts/restore-db.sh ./backups/profiza-YYYYMMDDTHHMMSSZ.dump
    ```
