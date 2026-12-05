import {
  IngredientMovementType,
  IngredientUnit,
  Prisma,
  PrismaClient,
} from "@prisma/client"
import { prisma, type PrismaTx } from "../prisma"
import { ConflictError, NotFoundError, ValidationError } from "../errors"
import { sanitizeText } from "../utils/format"
import type { ActorContext } from "../auth/session"
import { createNotification, recordAuditLog } from "./audit.service"
import { publishRealtimeEvent } from "../realtime/event-bus"

export const INGREDIENT_UNIT_LABELS: Record<IngredientUnit, string> = {
  UN: "un",
  G: "g",
  KG: "kg",
  ML: "ml",
  L: "L",
  SLICE: "fatia(s)",
  PORTION: "porção",
}

function toNumber3(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value === null || value === undefined) return 0
  const n = typeof value === "number" ? value : Number(value.toString())
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0
}

function toDec3(value: number): Prisma.Decimal {
  const safe = Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0
  return new Prisma.Decimal(safe.toFixed(3))
}

function toDec4(value: number): Prisma.Decimal {
  const safe = Number.isFinite(value) ? Math.round(value * 10000) / 10000 : 0
  return new Prisma.Decimal(safe.toFixed(4))
}

export function formatIngredientQty(qty: number, unit: IngredientUnit | string): string {
  const label = INGREDIENT_UNIT_LABELS[unit as IngredientUnit] ?? unit
  const clean = Number.isInteger(qty) ? String(qty) : String(Math.round(qty * 100) / 100).replace(".", ",")
  return `${clean} ${label}`
}

export interface IngredientSummary {
  id: string
  name: string
  sku: string | null
  unit: IngredientUnit
  unitLabel: string
  stockQty: number
  minStockQty: number
  costPerUnit: number
  stockStatus: "ACTIVE" | "LOW_STOCK" | "OUT_OF_STOCK"
  active: boolean
  productsCount: number
  linkedProducts: Array<{ productId: string; productName: string; quantity: number }>
  createdAt: string
  updatedAt: string
}

export async function listIngredients(
  tenantId: string,
  params: { search?: string; lowStock?: boolean } = {}
) {
  const search = params.search?.trim()
  const rows = await prisma.ingredient.findMany({
    where: {
      tenantId,
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { sku: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { name: "asc" },
    include: {
      products: {
        where: { product: { deletedAt: null } },
        include: { product: { select: { id: true, name: true } } },
      },
    },
  })

  let items: IngredientSummary[] = rows.map((ing) => {
    const stockQty = toNumber3(ing.stockQty)
    const minStockQty = toNumber3(ing.minStockQty)
    const stockStatus =
      stockQty <= 0
        ? "OUT_OF_STOCK"
        : stockQty <= minStockQty
          ? "LOW_STOCK"
          : "ACTIVE"

    return {
      id: ing.id,
      name: ing.name,
      sku: ing.sku,
      unit: ing.unit,
      unitLabel: INGREDIENT_UNIT_LABELS[ing.unit],
      stockQty,
      minStockQty,
      costPerUnit: Number(ing.costPerUnit.toString()),
      stockStatus,
      active: ing.active,
      productsCount: ing.products.length,
      linkedProducts: ing.products.map((p) => ({
        productId: p.product.id,
        productName: p.product.name,
        quantity: toNumber3(p.quantity),
      })),
      createdAt: ing.createdAt.toISOString(),
      updatedAt: ing.updatedAt.toISOString(),
    }
  })

  if (params.lowStock) {
    items = items.filter((i) => i.stockStatus !== "ACTIVE")
  }

  return { items }
}

export async function createIngredient(
  actor: ActorContext,
  input: {
    name: string
    sku?: string | null
    unit: IngredientUnit
    stockQty?: number
    minStockQty?: number
    costPerUnit?: number
  }
) {
  const name = sanitizeText(input.name, 120)
  if (!name) throw new ValidationError("Informe o nome do insumo.")

  const duplicate = await prisma.ingredient.findFirst({
    where: { tenantId: actor.tenantId, name, deletedAt: null },
  })
  if (duplicate) {
    throw new ConflictError(`Já existe um insumo cadastrado com o nome "${name}".`)
  }

  const initialStock = Math.max(0, input.stockQty ?? 0)
  const minStock = Math.max(0, input.minStockQty ?? 5)

  const created = await prisma.$transaction(async (tx) => {
    const ing = await tx.ingredient.create({
      data: {
        tenantId: actor.tenantId,
        name,
        sku: input.sku ? sanitizeText(input.sku, 60) : null,
        unit: input.unit,
        stockQty: toDec3(initialStock),
        minStockQty: toDec3(minStock),
        costPerUnit: toDec4(Math.max(0, input.costPerUnit ?? 0)),
      },
    })

    if (initialStock > 0) {
      await tx.ingredientStockMovement.create({
        data: {
          tenantId: actor.tenantId,
          ingredientId: ing.id,
          type: IngredientMovementType.IN,
          quantityDelta: toDec3(initialStock),
          previousQty: toDec3(0),
          newQty: toDec3(initialStock),
          reason: "Estoque inicial no cadastro do insumo",
          actorUserId: actor.userId,
        },
      })
    }

    return ing
  })

  publishRealtimeEvent(actor.tenantId, "stock.updated", {
    ingredientId: created.id,
    name: created.name,
  })
  publishRealtimeEvent(actor.tenantId, "catalog.updated", {
    entity: "ingredient",
    id: created.id,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "INGREDIENT_CREATED",
    entityType: "INGREDIENT",
    entityId: created.id,
    ipAddress: actor.ipAddress,
    metadata: { name: created.name, unit: created.unit, stockQty: initialStock },
  })

  return created
}

export async function updateIngredient(
  actor: ActorContext,
  ingredientId: string,
  input: {
    name?: string
    sku?: string | null
    unit?: IngredientUnit
    minStockQty?: number
    costPerUnit?: number
    active?: boolean
  }
) {
  const existing = await prisma.ingredient.findFirst({
    where: { id: ingredientId, tenantId: actor.tenantId, deletedAt: null },
  })
  if (!existing) throw new NotFoundError("Insumo não encontrado.")

  const updated = await prisma.ingredient.update({
    where: { id: existing.id },
    data: {
      ...(input.name !== undefined ? { name: sanitizeText(input.name, 120) } : {}),
      ...(input.sku !== undefined ? { sku: input.sku ? sanitizeText(input.sku, 60) : null } : {}),
      ...(input.unit !== undefined ? { unit: input.unit } : {}),
      ...(input.minStockQty !== undefined
        ? { minStockQty: toDec3(Math.max(0, input.minStockQty)) }
        : {}),
      ...(input.costPerUnit !== undefined
        ? { costPerUnit: toDec4(Math.max(0, input.costPerUnit)) }
        : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  })

  publishRealtimeEvent(actor.tenantId, "stock.updated", {
    ingredientId: updated.id,
    name: updated.name,
  })
  publishRealtimeEvent(actor.tenantId, "catalog.updated", {
    entity: "ingredient",
    id: updated.id,
  })

  return updated
}

export async function deleteIngredient(actor: ActorContext, ingredientId: string) {
  const existing = await prisma.ingredient.findFirst({
    where: { id: ingredientId, tenantId: actor.tenantId, deletedAt: null },
  })
  if (!existing) throw new NotFoundError("Insumo não encontrado.")

  await prisma.$transaction(async (tx) => {
    await tx.productIngredient.deleteMany({
      where: { ingredientId: existing.id, tenantId: actor.tenantId },
    })
    await tx.modifierIngredient.deleteMany({
      where: { ingredientId: existing.id, tenantId: actor.tenantId },
    })
    await tx.ingredient.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        active: false,
        name: `${existing.name} (removido ${Date.now().toString(36)})`,
      },
    })
  })

  publishRealtimeEvent(actor.tenantId, "stock.updated", { ingredientId })
  publishRealtimeEvent(actor.tenantId, "catalog.updated", { entity: "ingredient" })
  return { ok: true }
}

export async function adjustIngredientStock(
  actor: ActorContext,
  ingredientId: string,
  input: {
    type: "IN" | "OUT" | "ADJUSTMENT"
    quantity: number
    reason?: string | null
  }
) {
  if (!Number.isFinite(input.quantity) || input.quantity < 0) {
    throw new ValidationError("Quantidade inválida para movimentação de insumo.")
  }
  if (input.type !== "ADJUSTMENT" && input.quantity <= 0) {
    throw new ValidationError("A quantidade deve ser maior que zero.")
  }

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ingredients WHERE id = ${ingredientId} AND tenant_id = ${actor.tenantId} FOR UPDATE`
    const existing = await tx.ingredient.findFirst({
      where: { id: ingredientId, tenantId: actor.tenantId, deletedAt: null },
    })
    if (!existing) throw new NotFoundError("Insumo não encontrado.")

    const prev = toNumber3(existing.stockQty)
    const minQty = toNumber3(existing.minStockQty)
    let nextQty = prev
    let delta = 0

    if (input.type === "IN") {
      delta = input.quantity
      nextQty = prev + input.quantity
    } else if (input.type === "OUT") {
      if (prev < input.quantity) {
        throw new ConflictError(
          `Estoque insuficiente para "${existing.name}" (disponível: ${formatIngredientQty(
            prev,
            existing.unit
          )}).`
        )
      }
      delta = -input.quantity
      nextQty = prev - input.quantity
    } else {
      nextQty = input.quantity
      delta = nextQty - prev
    }

    const updated = await tx.ingredient.update({
      where: { id: existing.id },
      data: { stockQty: toDec3(nextQty) },
    })

    const move = await tx.ingredientStockMovement.create({
      data: {
        tenantId: actor.tenantId,
        ingredientId: existing.id,
        type: input.type as IngredientMovementType,
        quantityDelta: toDec3(delta),
        previousQty: toDec3(prev),
        newQty: toDec3(nextQty),
        reason: input.reason
          ? sanitizeText(input.reason, 280)
          : "Ajuste manual de estoque de insumo",
        actorUserId: actor.userId,
      },
    })

    return { updated, move, nextQty, minQty, unit: existing.unit, name: existing.name }
  })

  publishRealtimeEvent(actor.tenantId, "stock.updated", {
    ingredientId: result.updated.id,
    name: result.name,
    stockQty: result.nextQty,
  })

  if (result.nextQty <= result.minQty) {
    await createNotification({
      tenantId: actor.tenantId,
      type: "STOCK_LOW",
      title: `Insumo em estoque baixo: ${result.name}`,
      body: `Saldo atual: ${formatIngredientQty(result.nextQty, result.unit)} (mínimo: ${formatIngredientQty(result.minQty, result.unit)}).`,
      link: "/products",
    })
    publishRealtimeEvent(actor.tenantId, "stock.low", {
      ingredientId: result.updated.id,
      name: result.name,
      stockQty: result.nextQty,
      minStockQty: result.minQty,
    })
  }

  return result
}

export async function listIngredientMovements(
  tenantId: string,
  ingredientId?: string
) {
  const rows = await prisma.ingredientStockMovement.findMany({
    where: {
      tenantId,
      ...(ingredientId && ingredientId !== "all" ? { ingredientId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 120,
    include: {
      ingredient: { select: { id: true, name: true, unit: true, sku: true } },
      actor: { select: { name: true } },
    },
  })

  return {
    items: rows.map((m) => ({
      id: m.id,
      type: m.type,
      quantityDelta: toNumber3(m.quantityDelta),
      previousQty: toNumber3(m.previousQty),
      newQty: toNumber3(m.newQty),
      reason: m.reason,
      orderId: m.orderId,
      orderCode: m.orderCode,
      createdAt: m.createdAt.toISOString(),
      ingredient: {
        id: m.ingredient.id,
        name: m.ingredient.name,
        unit: m.ingredient.unit,
        unitLabel: INGREDIENT_UNIT_LABELS[m.ingredient.unit],
        sku: m.ingredient.sku,
      },
      actor: m.actor,
    })),
  }
}

export interface DeductedIngredientInfo {
  ingredientId: string
  name: string
  unit: IngredientUnit
  consumedQty: number
  previousQty: number
  newQty: number
  minStockQty: number
  isLowStock: boolean
}

/**
 * Atomically deducts raw ingredients (Ficha Técnica / Recipe BOM) when an order
 * enters kitchen preparation (`PREPARING`).
 * Locks rows in deterministic order to prevent deadlocks under concurrent KDS clicks.
 */
export async function deductOrderIngredientsInTx(
  tx: PrismaTx,
  params: {
    tenantId: string
    orderId: string
    orderCode: string
    actorUserId?: string | null
    items: Array<{
      productId: string | null
      productNameSnapshot: string
      quantity: number
      modifiersJson: Prisma.JsonValue
    }>
  }
): Promise<{
  deducted: DeductedIngredientInfo[]
  lowStockAlerts: DeductedIngredientInfo[]
}> {
  const productIds = Array.from(
    new Set(
      params.items
        .map((i) => i.productId)
        .filter((id): id is string => Boolean(id))
    )
  )

  const modifierIds: string[] = []
  for (const item of params.items) {
    if (Array.isArray(item.modifiersJson)) {
      for (const m of item.modifiersJson as Array<{ id?: string }>) {
        if (m?.id) modifierIds.push(m.id)
      }
    }
  }

  const [productRecipes, modifierRecipes] = await Promise.all([
    productIds.length > 0
      ? tx.productIngredient.findMany({
          where: { tenantId: params.tenantId, productId: { in: productIds } },
          include: { ingredient: true },
        })
      : Promise.resolve([]),
    modifierIds.length > 0
      ? tx.modifierIngredient.findMany({
          where: {
            tenantId: params.tenantId,
            modifierId: { in: Array.from(new Set(modifierIds)) },
          },
          include: { ingredient: true },
        })
      : Promise.resolve([]),
  ])

  // Aggregate total required quantity per ingredientId
  const neededByIngredient = new Map<
    string,
    { qty: number; sources: Set<string> }
  >()

  const addNeed = (ingredientId: string, qty: number, source: string) => {
    if (qty <= 0) return
    const curr = neededByIngredient.get(ingredientId) ?? {
      qty: 0,
      sources: new Set<string>(),
    }
    curr.qty = Math.round((curr.qty + qty) * 1000) / 1000
    curr.sources.add(source)
    neededByIngredient.set(ingredientId, curr)
  }

  for (const item of params.items) {
    if (item.productId) {
      const recipes = productRecipes.filter((r) => r.productId === item.productId)
      for (const r of recipes) {
        if (r.ingredient.deletedAt || !r.ingredient.active) continue
        addNeed(
          r.ingredientId,
          toNumber3(r.quantity) * item.quantity,
          `${item.quantity}x ${item.productNameSnapshot}`
        )
      }
    }
    if (Array.isArray(item.modifiersJson)) {
      for (const m of item.modifiersJson as Array<{
        id?: string
        name?: string
        quantity?: number
      }>) {
        if (!m?.id) continue
        const mQty = Math.max(1, Number(m.quantity || 1)) * item.quantity
        const mRecipes = modifierRecipes.filter((mr) => mr.modifierId === m.id)
        for (const mr of mRecipes) {
          if (mr.ingredient.deletedAt || !mr.ingredient.active) continue
          addNeed(
            mr.ingredientId,
            toNumber3(mr.quantity) * mQty,
            `Adicional ${m.name || "extra"} (${item.productNameSnapshot})`
          )
        }
      }
    }
  }

  if (neededByIngredient.size === 0) {
    return { deducted: [], lowStockAlerts: [] }
  }

  // Deterministic order prevents row-lock deadlocks between concurrent kitchen clicks
  const sortedIds = Array.from(neededByIngredient.keys()).sort()
  const deducted: DeductedIngredientInfo[] = []
  const lowStockAlerts: DeductedIngredientInfo[] = []

  for (const ingId of sortedIds) {
    const need = neededByIngredient.get(ingId)!
    await tx.$queryRaw`SELECT id FROM ingredients WHERE id = ${ingId} AND tenant_id = ${params.tenantId} FOR UPDATE`

    const ing = await tx.ingredient.findFirst({
      where: { id: ingId, tenantId: params.tenantId, deletedAt: null },
    })
    if (!ing) continue

    const prev = toNumber3(ing.stockQty)
    const minStock = toNumber3(ing.minStockQty)
    const nextQty = Math.max(0, Math.round((prev - need.qty) * 1000) / 1000)
    const actualDelta = Math.round((nextQty - prev) * 1000) / 1000
    const shortage = prev < need.qty ? Math.round((need.qty - prev) * 1000) / 1000 : 0

    await tx.ingredient.update({
      where: { id: ing.id },
      data: { stockQty: toDec3(nextQty) },
    })

    const sourceSummary = Array.from(need.sources).slice(0, 3).join(", ")
    const shortageNote =
      shortage > 0
        ? ` (estoque zerado — faltou ${formatIngredientQty(shortage, ing.unit)})`
        : ""

    await tx.ingredientStockMovement.create({
      data: {
        tenantId: params.tenantId,
        ingredientId: ing.id,
        type: IngredientMovementType.KITCHEN_USAGE,
        quantityDelta: toDec3(actualDelta),
        previousQty: toDec3(prev),
        newQty: toDec3(nextQty),
        reason: `Uso na cozinha — Pedido ${params.orderCode}: ${sourceSummary}${shortageNote}`,
        orderId: params.orderId,
        orderCode: params.orderCode,
        actorUserId: params.actorUserId ?? null,
      },
    })

    const info: DeductedIngredientInfo = {
      ingredientId: ing.id,
      name: ing.name,
      unit: ing.unit,
      consumedQty: need.qty,
      previousQty: prev,
      newQty: nextQty,
      minStockQty: minStock,
      isLowStock: nextQty <= minStock,
    }
    deducted.push(info)
    if (info.isLowStock) {
      lowStockAlerts.push(info)
    }
  }

  return { deducted, lowStockAlerts }
}

/**
 * Restores previously deducted kitchen ingredients if an order is cancelled while still in PREPARING.
 */
export async function returnOrderIngredientsInTx(
  tx: PrismaTx,
  params: {
    tenantId: string
    orderId: string
    orderCode: string
    actorUserId?: string | null
  }
): Promise<number> {
  const usageMoves = await tx.ingredientStockMovement.findMany({
    where: {
      tenantId: params.tenantId,
      orderId: params.orderId,
      type: IngredientMovementType.KITCHEN_USAGE,
    },
    orderBy: { ingredientId: "asc" },
  })
  if (usageMoves.length === 0) return 0

  let restored = 0
  for (const mv of usageMoves) {
    const qtyToReturn = Math.abs(toNumber3(mv.quantityDelta))
    if (qtyToReturn <= 0) continue

    await tx.$queryRaw`SELECT id FROM ingredients WHERE id = ${mv.ingredientId} AND tenant_id = ${params.tenantId} FOR UPDATE`
    const ing = await tx.ingredient.findFirst({
      where: { id: mv.ingredientId, tenantId: params.tenantId, deletedAt: null },
    })
    if (!ing) continue

    const prev = toNumber3(ing.stockQty)
    const nextQty = Math.round((prev + qtyToReturn) * 1000) / 1000
    await tx.ingredient.update({
      where: { id: ing.id },
      data: { stockQty: toDec3(nextQty) },
    })

    await tx.ingredientStockMovement.create({
      data: {
        tenantId: params.tenantId,
        ingredientId: ing.id,
        type: IngredientMovementType.KITCHEN_RETURN,
        quantityDelta: toDec3(qtyToReturn),
        previousQty: toDec3(prev),
        newQty: toDec3(nextQty),
        reason: `Estorno de insumo — cancelamento em preparo (${params.orderCode})`,
        orderId: params.orderId,
        orderCode: params.orderCode,
        actorUserId: params.actorUserId ?? null,
      },
    })
    restored += 1
  }
  return restored
}

/**
 * Returns the aggregated ingredients needed for a list of order items (for Kitchen KDS cards).
 */
export async function getRecipesByProductIds(
  tenantId: string,
  productIds: string[]
): Promise<
  Map<
    string,
    Array<{
      ingredientId: string
      name: string
      unit: IngredientUnit
      unitLabel: string
      quantity: number
      stockQty: number
    }>
  >
> {
  const map = new Map<
    string,
    Array<{
      ingredientId: string
      name: string
      unit: IngredientUnit
      unitLabel: string
      quantity: number
      stockQty: number
    }>
  >()
  if (productIds.length === 0) return map

  const rows = await prisma.productIngredient.findMany({
    where: {
      tenantId,
      productId: { in: Array.from(new Set(productIds)) },
      ingredient: { deletedAt: null, active: true },
    },
    include: { ingredient: true },
  })

  for (const r of rows) {
    const list = map.get(r.productId) ?? []
    list.push({
      ingredientId: r.ingredientId,
      name: r.ingredient.name,
      unit: r.ingredient.unit,
      unitLabel: INGREDIENT_UNIT_LABELS[r.ingredient.unit],
      quantity: toNumber3(r.quantity),
      stockQty: toNumber3(r.ingredient.stockQty),
    })
    map.set(r.productId, list)
  }
  return map
}

/**
 * Idempotent default ingredients & recipe BOM seeder for existing or seeded tenants.
 * Links X-Bacon, Hambúrguer Clássico, Pizzas, Salada, Bolo & Bebidas to real raw ingredients!
 */
export async function ensureDefaultIngredientsForTenant(
  client: PrismaClient | PrismaTx,
  tenantId: string
) {
  const existingCount = await client.ingredient.count({
    where: { tenantId, deletedAt: null },
  })
  if (existingCount > 0) return { seeded: false }

  const catalogDefs: Array<{
    key: string
    name: string
    sku: string
    unit: IngredientUnit
    stockQty: number
    minStockQty: number
    costPerUnit: number
  }> = [
    { key: "pao_brioche", name: "Pão Brioche Artesanal", sku: "INS-PAO-01", unit: IngredientUnit.UN, stockQty: 80, minStockQty: 15, costPerUnit: 2.2 },
    { key: "burger_angus", name: "Hambúrguer Angus 180g", sku: "INS-CAR-01", unit: IngredientUnit.UN, stockQty: 75, minStockQty: 15, costPerUnit: 7.5 },
    { key: "bacon", name: "Bacon Artesanal Defumado", sku: "INS-BAC-01", unit: IngredientUnit.G, stockQty: 3000, minStockQty: 500, costPerUnit: 0.055 },
    { key: "queijo_prato", name: "Queijo Prato (Fatia)", sku: "INS-QUE-01", unit: IngredientUnit.SLICE, stockQty: 120, minStockQty: 25, costPerUnit: 0.9 },
    { key: "queijo_cheddar", name: "Queijo Cheddar Inglês (Fatia)", sku: "INS-QUE-02", unit: IngredientUnit.SLICE, stockQty: 100, minStockQty: 20, costPerUnit: 1.3 },
    { key: "molho_casa", name: "Molho Especial / Barbecue", sku: "INS-MOL-01", unit: IngredientUnit.ML, stockQty: 2500, minStockQty: 400, costPerUnit: 0.02 },
    { key: "massa_pizza", name: "Massa de Pizza Fermentação 48h", sku: "INS-MAS-01", unit: IngredientUnit.UN, stockQty: 55, minStockQty: 10, costPerUnit: 4.5 },
    { key: "molho_tomate", name: "Molho San Marzano", sku: "INS-MOL-02", unit: IngredientUnit.ML, stockQty: 4000, minStockQty: 800, costPerUnit: 0.018 },
    { key: "mozzarella", name: "Mozzarella de Búfala", sku: "INS-QUE-03", unit: IngredientUnit.G, stockQty: 5000, minStockQty: 1000, costPerUnit: 0.065 },
    { key: "pepperoni", name: "Pepperoni Artesanal", sku: "INS-PEP-01", unit: IngredientUnit.G, stockQty: 2400, minStockQty: 500, costPerUnit: 0.085 },
    { key: "frango", name: "Peito de Frango Grelhado", sku: "INS-FRA-01", unit: IngredientUnit.G, stockQty: 3200, minStockQty: 600, costPerUnit: 0.032 },
    { key: "alface", name: "Alface Romana Orgânica", sku: "INS-ALF-01", unit: IngredientUnit.G, stockQty: 2000, minStockQty: 400, costPerUnit: 0.015 },
    { key: "chocolate", name: "Ganache Chocolate Belga 70%", sku: "INS-CHO-01", unit: IngredientUnit.G, stockQty: 1800, minStockQty: 400, costPerUnit: 0.09 },
    { key: "limao", name: "Limão Siciliano", sku: "INS-LIM-01", unit: IngredientUnit.UN, stockQty: 90, minStockQty: 20, costPerUnit: 1.1 },
  ]

  const byKey = new Map<string, string>()
  for (const def of catalogDefs) {
    const ing = await client.ingredient.create({
      data: {
        tenantId,
        name: def.name,
        sku: def.sku,
        unit: def.unit,
        stockQty: toDec3(def.stockQty),
        minStockQty: toDec3(def.minStockQty),
        costPerUnit: toDec4(def.costPerUnit),
      },
    })
    byKey.set(def.key, ing.id)
  }

  // Link existing products by SKU or name match
  const products = await client.product.findMany({
    where: { tenantId, deletedAt: null },
    select: { id: true, sku: true, name: true },
  })

  const recipeRules: Array<{
    match: (p: { sku: string | null; name: string }) => boolean
    ingredients: Array<[string, number]>
  }> = [
    {
      match: (p) => p.sku === "UT-BUR-02" || /x-?bacon/i.test(p.name),
      ingredients: [
        ["pao_brioche", 1],
        ["burger_angus", 1],
        ["bacon", 80],
        ["queijo_prato", 2],
        ["molho_casa", 35],
      ],
    },
    {
      match: (p) => p.sku === "UT-BUR-01" || (/hamb[uú]rguer/i.test(p.name) && !/bacon/i.test(p.name)),
      ingredients: [
        ["pao_brioche", 1],
        ["burger_angus", 1],
        ["queijo_cheddar", 2],
        ["molho_casa", 30],
      ],
    },
    {
      match: (p) => p.sku === "UT-PIZ-01" || /margherita/i.test(p.name),
      ingredients: [
        ["massa_pizza", 1],
        ["molho_tomate", 120],
        ["mozzarella", 180],
      ],
    },
    {
      match: (p) => p.sku === "UT-PIZ-02" || /pepperoni/i.test(p.name),
      ingredients: [
        ["massa_pizza", 1],
        ["molho_tomate", 120],
        ["mozzarella", 150],
        ["pepperoni", 90],
      ],
    },
    {
      match: (p) => p.sku === "UT-SAL-01" || /caesar/i.test(p.name),
      ingredients: [
        ["alface", 150],
        ["frango", 160],
        ["molho_casa", 45],
      ],
    },
    {
      match: (p) => p.sku === "UT-SOB-01" || /chocolate/i.test(p.name),
      ingredients: [["chocolate", 110]],
    },
    {
      match: (p) => p.sku === "UT-BEB-01" || /limonada/i.test(p.name),
      ingredients: [["limao", 2]],
    },
  ]

  for (const prod of products) {
    const matched = recipeRules.find((r) => r.match(prod))
    if (!matched) continue
    for (const [key, qty] of matched.ingredients) {
      const ingId = byKey.get(key)
      if (!ingId) continue
      await client.productIngredient.upsert({
        where: { productId_ingredientId: { productId: prod.id, ingredientId: ingId } },
        update: { quantity: toDec3(qty) },
        create: {
          tenantId,
          productId: prod.id,
          ingredientId: ingId,
          quantity: toDec3(qty),
        },
      })
    }
  }

  // Link extra modifiers (e.g., Bacon extra -> +50g bacon, Queijo cheddar extra -> +2 fatias)
  const modifiers = await client.modifier.findMany({
    where: { tenantId, active: true },
    select: { id: true, name: true },
  })
  for (const mod of modifiers) {
    if (/bacon/i.test(mod.name) && byKey.has("bacon")) {
      await client.modifierIngredient.upsert({
        where: {
          modifierId_ingredientId: {
            modifierId: mod.id,
            ingredientId: byKey.get("bacon")!,
          },
        },
        update: { quantity: toDec3(50) },
        create: {
          tenantId,
          modifierId: mod.id,
          ingredientId: byKey.get("bacon")!,
          quantity: toDec3(50),
        },
      })
    } else if (/cheddar/i.test(mod.name) && byKey.has("queijo_cheddar")) {
      await client.modifierIngredient.upsert({
        where: {
          modifierId_ingredientId: {
            modifierId: mod.id,
            ingredientId: byKey.get("queijo_cheddar")!,
          },
        },
        update: { quantity: toDec3(2) },
        create: {
          tenantId,
          modifierId: mod.id,
          ingredientId: byKey.get("queijo_cheddar")!,
          quantity: toDec3(2),
        },
      })
    }
  }

  return { seeded: true, count: catalogDefs.length }
}
