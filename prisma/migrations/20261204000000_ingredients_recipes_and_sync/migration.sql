-- =============================================================================
-- Migration: Ingredients (Insumos), Recipe BOM (Ficha Técnica), Kitchen Auto-Deduction & RLS
-- =============================================================================

CREATE TYPE "IngredientUnit" AS ENUM ('UN', 'G', 'KG', 'ML', 'L', 'SLICE', 'PORTION');
CREATE TYPE "IngredientMovementType" AS ENUM ('IN', 'OUT', 'ADJUSTMENT', 'KITCHEN_USAGE', 'KITCHEN_RETURN');

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "ingredients_deducted_at" TIMESTAMP(3);

CREATE TABLE "ingredients" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "sku" TEXT,
  "unit" "IngredientUnit" NOT NULL DEFAULT 'UN',
  "stock_qty" DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  "min_stock_qty" DECIMAL(12,3) NOT NULL DEFAULT 5.000,
  "cost_per_unit" DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "deleted_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ingredients_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "product_ingredients" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "ingredient_id" TEXT NOT NULL,
  "quantity" DECIMAL(12,3) NOT NULL,
  CONSTRAINT "product_ingredients_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "modifier_ingredients" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "modifier_id" TEXT NOT NULL,
  "ingredient_id" TEXT NOT NULL,
  "quantity" DECIMAL(12,3) NOT NULL,
  CONSTRAINT "modifier_ingredients_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ingredient_stock_movements" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "ingredient_id" TEXT NOT NULL,
  "type" "IngredientMovementType" NOT NULL,
  "quantity_delta" DECIMAL(12,3) NOT NULL,
  "previous_qty" DECIMAL(12,3) NOT NULL,
  "new_qty" DECIMAL(12,3) NOT NULL,
  "reason" TEXT,
  "order_id" TEXT,
  "order_code" TEXT,
  "actor_user_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ingredient_stock_movements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ingredients_tenant_id_name_key" ON "ingredients"("tenant_id", "name");
CREATE INDEX "ingredients_tenant_id_active_idx" ON "ingredients"("tenant_id", "active");

CREATE UNIQUE INDEX "product_ingredients_product_id_ingredient_id_key" ON "product_ingredients"("product_id", "ingredient_id");
CREATE INDEX "product_ingredients_tenant_id_product_id_idx" ON "product_ingredients"("tenant_id", "product_id");
CREATE INDEX "product_ingredients_tenant_id_ingredient_id_idx" ON "product_ingredients"("tenant_id", "ingredient_id");

CREATE UNIQUE INDEX "modifier_ingredients_modifier_id_ingredient_id_key" ON "modifier_ingredients"("modifier_id", "ingredient_id");
CREATE INDEX "modifier_ingredients_tenant_id_modifier_id_idx" ON "modifier_ingredients"("tenant_id", "modifier_id");
CREATE INDEX "modifier_ingredients_tenant_id_ingredient_id_idx" ON "modifier_ingredients"("tenant_id", "ingredient_id");

CREATE INDEX "ingredient_stock_movements_tenant_id_ingredient_id_created_at_idx" ON "ingredient_stock_movements"("tenant_id", "ingredient_id", "created_at");
CREATE INDEX "ingredient_stock_movements_tenant_id_order_id_idx" ON "ingredient_stock_movements"("tenant_id", "order_id");

ALTER TABLE "ingredients"
  ADD CONSTRAINT "ingredients_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "product_ingredients"
  ADD CONSTRAINT "product_ingredients_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "product_ingredients_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "product_ingredients_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "modifier_ingredients"
  ADD CONSTRAINT "modifier_ingredients_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "modifier_ingredients_modifier_id_fkey" FOREIGN KEY ("modifier_id") REFERENCES "modifiers"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "modifier_ingredients_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ingredient_stock_movements"
  ADD CONSTRAINT "ingredient_stock_movements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ingredient_stock_movements_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ingredient_stock_movements_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "ingredient_stock_movements_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Supabase PostgreSQL Row-Level Security (RLS) on all new tenant-scoped tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'ingredients',
    'product_ingredients',
    'modifier_ingredients',
    'ingredient_stock_movements'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (current_setting(''app.current_tenant_id'', true) IS NULL OR tenant_id = current_setting(''app.current_tenant_id'', true)) WITH CHECK (current_setting(''app.current_tenant_id'', true) IS NULL OR tenant_id = current_setting(''app.current_tenant_id'', true));',
      tbl
    );
  END LOOP;
END $$;
