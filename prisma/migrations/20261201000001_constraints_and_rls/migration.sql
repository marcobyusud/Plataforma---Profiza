-- =============================================================================
-- Migration 002: PostgreSQL Integrity CHECK Constraints & Multi-Tenant Indexes
-- =============================================================================

ALTER TABLE "products"
  ADD CONSTRAINT "chk_products_price_non_negative" CHECK ("price" >= 0),
  ADD CONSTRAINT "chk_products_promo_price_non_negative" CHECK ("promo_price" IS NULL OR "promo_price" >= 0),
  ADD CONSTRAINT "chk_products_stock_non_negative" CHECK ("stock_qty" >= 0),
  ADD CONSTRAINT "chk_products_min_stock_non_negative" CHECK ("min_stock_qty" >= 0);

ALTER TABLE "modifiers"
  ADD CONSTRAINT "chk_modifiers_price_non_negative" CHECK ("price_delta" >= 0),
  ADD CONSTRAINT "chk_modifiers_max_qty_positive" CHECK ("max_quantity" > 0);

ALTER TABLE "combos"
  ADD CONSTRAINT "chk_combos_price_non_negative" CHECK ("price" >= 0);

ALTER TABLE "combo_items"
  ADD CONSTRAINT "chk_combo_items_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "order_items"
  ADD CONSTRAINT "chk_order_items_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "chk_order_items_unit_price_non_negative" CHECK ("unit_price" >= 0),
  ADD CONSTRAINT "chk_order_items_total_non_negative" CHECK ("total_price" >= 0);

ALTER TABLE "cart_items"
  ADD CONSTRAINT "chk_cart_items_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "chk_cart_items_unit_price_non_negative" CHECK ("unit_price" >= 0),
  ADD CONSTRAINT "chk_cart_items_total_non_negative" CHECK ("total_price" >= 0);

ALTER TABLE "orders"
  ADD CONSTRAINT "chk_orders_amounts_non_negative" CHECK ("subtotal" >= 0 AND "delivery_fee" >= 0 AND "discount" >= 0 AND "total" >= 0);

ALTER TABLE "payments"
  ADD CONSTRAINT "chk_payments_amounts_non_negative" CHECK ("amount" >= 0 AND "fee_amount" >= 0 AND "refunded_amount" >= 0);

ALTER TABLE "refunds"
  ADD CONSTRAINT "chk_refunds_amount_positive" CHECK ("amount" > 0);

-- Trigram / case-insensitive lookup indexes for search performance
CREATE INDEX IF NOT EXISTS "idx_products_tenant_name" ON "products" ("tenant_id", lower("name"));
CREATE INDEX IF NOT EXISTS "idx_customers_tenant_name" ON "customers" ("tenant_id", lower("name"));
CREATE INDEX IF NOT EXISTS "idx_orders_tenant_code" ON "orders" ("tenant_id", "code");
