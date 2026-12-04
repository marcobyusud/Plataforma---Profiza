-- =============================================================================
-- Migration: PostgreSQL RLS (Supabase-compatible), Expiration Indexes & Hardening
-- =============================================================================

-- 1. Scope Payment.idempotency_key uniqueness per tenant (prevents cross-tenant 409 collisions)
DROP INDEX IF EXISTS "payments_idempotency_key_key";
CREATE UNIQUE INDEX IF NOT EXISTS "payments_tenant_id_idempotency_key_key"
  ON "payments"("tenant_id", "idempotency_key");

-- 2. Cleanup & retention indexes on expires_at
CREATE INDEX IF NOT EXISTS "sessions_expires_at_idx" ON "sessions"("expires_at");
CREATE INDEX IF NOT EXISTS "password_resets_expires_at_idx" ON "password_resets"("expires_at");
CREATE INDEX IF NOT EXISTS "email_verifications_expires_at_idx" ON "email_verifications"("expires_at");
CREATE INDEX IF NOT EXISTS "carts_expires_at_idx" ON "carts"("expires_at");
CREATE INDEX IF NOT EXISTS "cart_handoffs_expires_at_idx" ON "cart_handoffs"("expires_at");

-- 3. Enable PostgreSQL Row-Level Security (RLS) on tenant-scoped tables.
-- Policies enforce strict tenant_id isolation whenever `app.current_tenant_id` is set
-- via `SET LOCAL app.current_tenant_id = '<tenantId>'` (Supabase / non-superuser roles),
-- while allowing system/public-slug/auth lookups when `app.current_tenant_id` is unset.
DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'stores',
    'tenant_members',
    'invitations',
    'customers',
    'customer_addresses',
    'categories',
    'products',
    'modifier_groups',
    'combos',
    'stock_movements',
    'menu_settings',
    'carts',
    'cart_handoffs',
    'menu_events',
    'orders',
    'payments',
    'refunds',
    'whatsapp_conversations',
    'whatsapp_messages',
    'whatsapp_templates',
    'integrations',
    'notifications',
    'audit_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (
         COALESCE(NULLIF(current_setting(''app.current_tenant_id'', true), ''''), tenant_id) = tenant_id
       ) WITH CHECK (
         COALESCE(NULLIF(current_setting(''app.current_tenant_id'', true), ''''), tenant_id) = tenant_id
       );',
      tbl
    );
  END LOOP;
END $$;
