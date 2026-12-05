import { Prisma, StockMovementType } from "@prisma/client"
import { prisma, centsToDecimal, decimalToCents } from "../prisma"
import { NotFoundError, ValidationError } from "../errors"
import { sanitizeText } from "../utils/format"
import type { ActorContext } from "../auth/session"
import { createNotification, recordAuditLog } from "./audit.service"
import { publishRealtimeEvent } from "../realtime/event-bus"
import { INGREDIENT_UNIT_LABELS } from "./ingredients.service"

// =============================================================================
// CATEGORIES
// =============================================================================

export async function listCategories(tenantId: string, includeInactive = true) {
  return prisma.category.findMany({
    where: {
      tenantId,
      deletedAt: null,
      ...(includeInactive ? {} : { active: true }),
    },
    orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
    include: {
      _count: {
        select: { products: { where: { deletedAt: null } } },
      },
    },
  })
}

export async function createCategory(
  actor: ActorContext,
  input: {
    name: string
    description?: string | null
    imageUrl?: string | null
    displayOrder?: number
    active?: boolean
  }
) {
  const cat = await prisma.category.create({
    data: {
      tenantId: actor.tenantId,
      storeId: actor.storeId,
      name: sanitizeText(input.name, 100),
      description: input.description ? sanitizeText(input.description, 500) : null,
      imageUrl: input.imageUrl || null,
      displayOrder: input.displayOrder ?? 0,
      active: input.active ?? true,
    },
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "CATEGORY_CREATED",
    entityType: "CATEGORY",
    entityId: cat.id,
    ipAddress: actor.ipAddress,
  })

  return cat
}

export async function updateCategory(
  actor: ActorContext,
  categoryId: string,
  input: {
    name?: string
    description?: string | null
    imageUrl?: string | null
    displayOrder?: number
    active?: boolean
  }
) {
  const existing = await prisma.category.findFirst({
    where: { id: categoryId, tenantId: actor.tenantId, deletedAt: null },
  })
  if (!existing) throw new NotFoundError("Categoria não encontrada.")

  return prisma.category.update({
    where: { id: existing.id },
    data: {
      ...(input.name !== undefined ? { name: sanitizeText(input.name, 100) } : {}),
      ...(input.description !== undefined
        ? { description: input.description ? sanitizeText(input.description, 500) : null }
        : {}),
      ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
      ...(input.displayOrder !== undefined ? { displayOrder: input.displayOrder } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    },
  })
}

export async function deleteCategory(actor: ActorContext, categoryId: string) {
  const existing = await prisma.category.findFirst({
    where: { id: categoryId, tenantId: actor.tenantId, deletedAt: null },
  })
  if (!existing) throw new NotFoundError("Categoria não encontrada.")

  // Soft delete preserves referential history
  await prisma.category.update({
    where: { id: existing.id },
    data: { active: false, deletedAt: new Date() },
  })

  return { ok: true }
}

// =============================================================================
// PRODUCTS
// =============================================================================

export interface ListProductsParams {
  search?: string
  categoryId?: string
  available?: boolean
  featured?: boolean
  lowStock?: boolean
  page?: number
  pageSize?: number
}

export async function listProducts(
  tenantId: string,
  params: ListProductsParams = {}
) {
  const page = Math.max(1, params.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 50))
  const search = params.search?.trim()

  const where: Prisma.ProductWhereInput = {
    tenantId,
    deletedAt: null,
    ...(params.categoryId && params.categoryId !== "all"
      ? { categoryId: params.categoryId }
      : {}),
    ...(params.available !== undefined ? { available: params.available } : {}),
    ...(params.featured !== undefined ? { featured: params.featured } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
            { sku: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  }

  const [total, rawProducts] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        category: { select: { id: true, name: true } },
        variants: { where: { active: true }, orderBy: { displayOrder: "asc" } },
        modifierGroups: {
          orderBy: { displayOrder: "asc" },
          include: {
            modifierGroup: {
              include: {
                modifiers: { where: { active: true }, orderBy: { displayOrder: "asc" } },
              },
            },
          },
        },
        ingredients: {
          where: { ingredient: { deletedAt: null } },
          include: {
            ingredient: {
              select: { id: true, name: true, unit: true, stockQty: true },
            },
          },
        },
      },
    }),
  ])

  let items = rawProducts.map((p) => {
    const stockStatus = !p.trackStock
      ? "ACTIVE"
      : p.stockQty <= 0
        ? "OUT_OF_STOCK"
        : p.stockQty <= p.minStockQty
          ? "LOW_STOCK"
          : "ACTIVE"

    return {
      id: p.id,
      categoryId: p.categoryId,
      categoryName: p.category?.name ?? "Sem categoria",
      name: p.name,
      description: p.description,
      sku: p.sku,
      imageUrl: p.imageUrl,
      emoji: p.emoji,
      priceCents: decimalToCents(p.price),
      promoPriceCents: p.promoPrice ? decimalToCents(p.promoPrice) : null,
      effectivePriceCents: p.promoPrice
        ? decimalToCents(p.promoPrice)
        : decimalToCents(p.price),
      trackStock: p.trackStock,
      stockQty: p.stockQty,
      minStockQty: p.minStockQty,
      stockStatus,
      available: p.available,
      active: p.active,
      featured: p.featured,
      channels: Array.isArray(p.channels) ? (p.channels as string[]) : [],
      displayOrder: p.displayOrder,
      prepTimeMinutes: p.prepTimeMinutes,
      variants: p.variants.map((v) => ({
        id: v.id,
        groupName: v.groupName,
        name: v.name,
        priceDeltaCents: decimalToCents(v.priceDelta),
        sku: v.sku,
        active: v.active,
      })),
      modifierGroups: p.modifierGroups.map((pmg) => ({
        id: pmg.modifierGroup.id,
        name: pmg.modifierGroup.name,
        description: pmg.modifierGroup.description,
        minSelection: pmg.modifierGroup.minSelection,
        maxSelection: pmg.modifierGroup.maxSelection,
        required: pmg.modifierGroup.required,
        modifiers: pmg.modifierGroup.modifiers.map((m) => ({
          id: m.id,
          name: m.name,
          priceDeltaCents: decimalToCents(m.priceDelta),
          maxQuantity: m.maxQuantity,
        })),
      })),
      recipe: p.ingredients.map((pi) => ({
        ingredientId: pi.ingredientId,
        ingredientName: pi.ingredient.name,
        unit: pi.ingredient.unit,
        unitLabel: INGREDIENT_UNIT_LABELS[pi.ingredient.unit],
        quantity: Number(pi.quantity.toString()),
        stockQty: Number(pi.ingredient.stockQty.toString()),
      })),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    }
  })

  if (params.lowStock) {
    items = items.filter((p) => p.trackStock && p.stockQty <= p.minStockQty)
  }

  return {
    items,
    pagination: {
      page,
      pageSize,
      total: params.lowStock ? items.length : total,
      totalPages: Math.max(1, Math.ceil((params.lowStock ? items.length : total) / pageSize)),
    },
  }
}

export interface ProductUpsertInput {
  name: string
  description?: string | null
  categoryId?: string | null
  sku?: string | null
  imageUrl?: string | null
  emoji?: string
  priceCents: number
  promoPriceCents?: number | null
  trackStock?: boolean
  stockQty?: number
  minStockQty?: number
  available?: boolean
  active?: boolean
  featured?: boolean
  channels?: string[]
  displayOrder?: number
  prepTimeMinutes?: number
  variants?: Array<{
    groupName: string
    name: string
    priceDeltaCents: number
    sku?: string
  }>
  modifierGroupIds?: string[]
  recipe?: Array<{ ingredientId: string; quantity: number }>
}

export async function createProduct(
  actor: ActorContext,
  input: ProductUpsertInput
) {
  if (input.priceCents < 0) {
    throw new ValidationError("O preço do produto não pode ser negativo.")
  }
  if (
    input.promoPriceCents !== undefined &&
    input.promoPriceCents !== null &&
    (input.promoPriceCents < 0 || input.promoPriceCents > input.priceCents)
  ) {
    throw new ValidationError(
      "O preço promocional deve ser positivo e menor ou igual ao preço regular."
    )
  }

  if (input.categoryId) {
    const cat = await prisma.category.findFirst({
      where: { id: input.categoryId, tenantId: actor.tenantId, deletedAt: null },
    })
    if (!cat) throw new ValidationError("Categoria inválida para esta empresa.")
  }

  const product = await prisma.$transaction(async (tx) => {
    const created = await tx.product.create({
      data: {
        tenantId: actor.tenantId,
        storeId: actor.storeId,
        categoryId: input.categoryId || null,
        name: sanitizeText(input.name, 140),
        description: input.description
          ? sanitizeText(input.description, 1000)
          : null,
        sku: input.sku ? sanitizeText(input.sku, 60) : null,
        imageUrl: input.imageUrl || null,
        emoji: input.emoji || "🍽️",
        price: centsToDecimal(input.priceCents),
        promoPrice:
          input.promoPriceCents !== undefined && input.promoPriceCents !== null
            ? centsToDecimal(input.promoPriceCents)
            : null,
        trackStock: input.trackStock ?? true,
        stockQty: Math.max(0, input.stockQty ?? 0),
        minStockQty: Math.max(0, input.minStockQty ?? 5),
        available: input.available ?? true,
        active: input.active ?? true,
        featured: input.featured ?? false,
        channels: input.channels ?? ["DIGITAL_MENU", "WHATSAPP", "POS", "WEBSITE"],
        displayOrder: input.displayOrder ?? 0,
        prepTimeMinutes: Math.max(1, input.prepTimeMinutes ?? 15),
      },
    })

    if (input.variants && input.variants.length > 0) {
      await tx.productVariant.createMany({
        data: input.variants.map((v, idx) => ({
          tenantId: actor.tenantId,
          productId: created.id,
          groupName: sanitizeText(v.groupName || "Tamanho", 60),
          name: sanitizeText(v.name, 80),
          priceDelta: centsToDecimal(v.priceDeltaCents || 0),
          sku: v.sku || null,
          displayOrder: idx + 1,
        })),
      })
    }

    if (input.modifierGroupIds && input.modifierGroupIds.length > 0) {
      const validGroups = await tx.modifierGroup.findMany({
        where: { id: { in: input.modifierGroupIds }, tenantId: actor.tenantId },
        select: { id: true },
      })
      if (validGroups.length > 0) {
        await tx.productModifierGroup.createMany({
          data: validGroups.map((g, idx) => ({
            tenantId: actor.tenantId,
            productId: created.id,
            modifierGroupId: g.id,
            displayOrder: idx + 1,
          })),
        })
      }
    }

    if (input.recipe && input.recipe.length > 0) {
      const uniqueIds = Array.from(new Set(input.recipe.map((r) => r.ingredientId)))
      const validIngredients = await tx.ingredient.findMany({
        where: { id: { in: uniqueIds }, tenantId: actor.tenantId, deletedAt: null },
        select: { id: true },
      })
      const validSet = new Set(validIngredients.map((i) => i.id))
      const rows = input.recipe
        .filter((r) => validSet.has(r.ingredientId) && r.quantity > 0)
        .map((r) => ({
          tenantId: actor.tenantId,
          productId: created.id,
          ingredientId: r.ingredientId,
          quantity: new Prisma.Decimal(Number(r.quantity).toFixed(3)),
        }))
      if (rows.length > 0) {
        await tx.productIngredient.createMany({ data: rows, skipDuplicates: true })
      }
    }

    if ((input.stockQty ?? 0) > 0) {
      await tx.stockMovement.create({
        data: {
          tenantId: actor.tenantId,
          productId: created.id,
          type: StockMovementType.IN,
          quantityDelta: input.stockQty ?? 0,
          previousQty: 0,
          newQty: input.stockQty ?? 0,
          reason: "Estoque inicial no cadastro do produto",
          actorUserId: actor.userId,
        },
      })
    }

    await tx.productAuditLog.create({
      data: {
        tenantId: actor.tenantId,
        productId: created.id,
        actorUserId: actor.userId,
        changesJson: { event: "CREATED", name: created.name, priceCents: input.priceCents },
      },
    })

    return created
  })

  publishRealtimeEvent(actor.tenantId, "catalog.updated", {
    entity: "product",
    id: product.id,
  })
  publishRealtimeEvent(actor.tenantId, "stock.updated", {
    productId: product.id,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "PRODUCT_CREATED",
    entityType: "PRODUCT",
    entityId: product.id,
    ipAddress: actor.ipAddress,
  })

  return product
}

export async function updateProduct(
  actor: ActorContext,
  productId: string,
  input: Partial<ProductUpsertInput>
) {
  const existing = await prisma.product.findFirst({
    where: { id: productId, tenantId: actor.tenantId, deletedAt: null },
  })
  if (!existing) throw new NotFoundError("Produto não encontrado.")

  if (input.priceCents !== undefined && input.priceCents < 0) {
    throw new ValidationError("O preço não pode ser negativo.")
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (input.categoryId) {
      const cat = await tx.category.findFirst({
        where: { id: input.categoryId, tenantId: actor.tenantId, deletedAt: null },
        select: { id: true },
      })
      if (!cat) {
        throw new NotFoundError("Categoria selecionada não pertence a este estabelecimento.")
      }
    }

    const nextPriceCents =
      input.priceCents !== undefined
        ? input.priceCents
        : decimalToCents(existing.price)
    const nextPromoCents =
      input.promoPriceCents !== undefined
        ? input.promoPriceCents
        : existing.promoPrice !== null
          ? decimalToCents(existing.promoPrice)
          : null

    if (
      nextPromoCents !== null &&
      (nextPromoCents < 0 || nextPromoCents > nextPriceCents)
    ) {
      throw new ValidationError(
        "O preço promocional deve ser positivo e menor ou igual ao preço regular."
      )
    }

    const prod = await tx.product.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: sanitizeText(input.name, 140) } : {}),
        ...(input.description !== undefined
          ? { description: input.description ? sanitizeText(input.description, 1000) : null }
          : {}),
        ...(input.categoryId !== undefined ? { categoryId: input.categoryId || null } : {}),
        ...(input.sku !== undefined ? { sku: input.sku || null } : {}),
        ...(input.imageUrl !== undefined ? { imageUrl: input.imageUrl } : {}),
        ...(input.emoji !== undefined ? { emoji: input.emoji } : {}),
        ...(input.priceCents !== undefined
          ? { price: centsToDecimal(input.priceCents) }
          : {}),
        ...(input.promoPriceCents !== undefined
          ? {
              promoPrice:
                input.promoPriceCents !== null
                  ? centsToDecimal(input.promoPriceCents)
                  : null,
            }
          : {}),
        ...(input.trackStock !== undefined ? { trackStock: input.trackStock } : {}),
        ...(input.minStockQty !== undefined
          ? { minStockQty: Math.max(0, input.minStockQty) }
          : {}),
        ...(input.available !== undefined ? { available: input.available } : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
        ...(input.featured !== undefined ? { featured: input.featured } : {}),
        ...(input.channels !== undefined ? { channels: input.channels } : {}),
        ...(input.displayOrder !== undefined ? { displayOrder: input.displayOrder } : {}),
        ...(input.prepTimeMinutes !== undefined
          ? { prepTimeMinutes: Math.max(1, input.prepTimeMinutes) }
          : {}),
      },
    })

    if (input.variants !== undefined) {
      await tx.productVariant.deleteMany({
        where: { productId: existing.id, tenantId: actor.tenantId },
      })
      if (input.variants.length > 0) {
        await tx.productVariant.createMany({
          data: input.variants.map((v, idx) => ({
            tenantId: actor.tenantId,
            productId: existing.id,
            groupName: sanitizeText(v.groupName || "Tamanho", 60),
            name: sanitizeText(v.name, 80),
            priceDelta: centsToDecimal(v.priceDeltaCents || 0),
            sku: v.sku || null,
            displayOrder: idx + 1,
          })),
        })
      }
    }

    if (input.modifierGroupIds !== undefined) {
      await tx.productModifierGroup.deleteMany({
        where: { productId: existing.id, tenantId: actor.tenantId },
      })
      if (input.modifierGroupIds.length > 0) {
        const validGroups = await tx.modifierGroup.findMany({
          where: { id: { in: input.modifierGroupIds }, tenantId: actor.tenantId },
          select: { id: true },
        })
        await tx.productModifierGroup.createMany({
          data: validGroups.map((g, idx) => ({
            tenantId: actor.tenantId,
            productId: existing.id,
            modifierGroupId: g.id,
            displayOrder: idx + 1,
          })),
        })
      }
    }

    if (input.recipe !== undefined) {
      await tx.productIngredient.deleteMany({
        where: { productId: existing.id, tenantId: actor.tenantId },
      })
      if (input.recipe.length > 0) {
        const uniqueIds = Array.from(new Set(input.recipe.map((r) => r.ingredientId)))
        const validIngredients = await tx.ingredient.findMany({
          where: { id: { in: uniqueIds }, tenantId: actor.tenantId, deletedAt: null },
          select: { id: true },
        })
        const validSet = new Set(validIngredients.map((i) => i.id))
        const rows = input.recipe
          .filter((r) => validSet.has(r.ingredientId) && r.quantity > 0)
          .map((r) => ({
            tenantId: actor.tenantId,
            productId: existing.id,
            ingredientId: r.ingredientId,
            quantity: new Prisma.Decimal(Number(r.quantity).toFixed(3)),
          }))
        if (rows.length > 0) {
          await tx.productIngredient.createMany({ data: rows, skipDuplicates: true })
        }
      }
    }

    await tx.productAuditLog.create({
      data: {
        tenantId: actor.tenantId,
        productId: existing.id,
        actorUserId: actor.userId,
        changesJson: {
          previousPriceCents: decimalToCents(existing.price),
          nextPriceCents,
          available: prod.available,
          active: prod.active,
        },
      },
    })

    return prod
  })

  publishRealtimeEvent(actor.tenantId, "catalog.updated", {
    entity: "product",
    id: existing.id,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "PRODUCT_UPDATED",
    entityType: "PRODUCT",
    entityId: existing.id,
    ipAddress: actor.ipAddress,
  })

  return updated
}

export async function deleteProduct(actor: ActorContext, productId: string) {
  const existing = await prisma.product.findFirst({
    where: { id: productId, tenantId: actor.tenantId, deletedAt: null },
  })
  if (!existing) throw new NotFoundError("Produto não encontrado.")

  await prisma.product.update({
    where: { id: existing.id },
    data: { active: false, available: false, deletedAt: new Date() },
  })

  publishRealtimeEvent(actor.tenantId, "catalog.updated", {
    entity: "product",
    id: existing.id,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "PRODUCT_DELETED",
    entityType: "PRODUCT",
    entityId: existing.id,
    ipAddress: actor.ipAddress,
  })

  return { ok: true }
}

// =============================================================================
// STOCK MOVEMENTS (TRANSACTIONAL)
// =============================================================================

export async function adjustProductStock(
  actor: ActorContext,
  productId: string,
  input: {
    type: StockMovementType
    quantity: number
    reason: string
  }
) {
  if (!Number.isInteger(input.quantity)) {
    throw new ValidationError("Quantidade de movimentação deve ser um número inteiro.")
  }
  if (input.type === StockMovementType.ADJUSTMENT && input.quantity < 0) {
    throw new ValidationError("O saldo de ajuste direto não pode ser negativo.")
  }
  if (input.type !== StockMovementType.ADJUSTMENT && input.quantity === 0) {
    throw new ValidationError("Quantidade de movimentação deve ser diferente de zero.")
  }

  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM products WHERE id = ${productId} AND tenant_id = ${actor.tenantId} FOR UPDATE`
    const product = await tx.product.findFirst({
      where: { id: productId, tenantId: actor.tenantId, deletedAt: null },
    })
    if (!product) throw new NotFoundError("Produto não encontrado.")

    let delta = input.quantity
    if (input.type === StockMovementType.OUT && delta > 0) {
      delta = -delta
    }
    if (input.type === StockMovementType.IN && delta < 0) {
      delta = Math.abs(delta)
    }

    const newQty =
      input.type === StockMovementType.ADJUSTMENT
        ? Math.max(0, input.quantity)
        : product.stockQty + delta

    if (newQty < 0) {
      throw new ValidationError(
        `Estoque insuficiente para ${product.name}. Disponível: ${product.stockQty}.`
      )
    }

    const actualDelta = newQty - product.stockQty

    const updated = await tx.product.update({
      where: { id: product.id },
      data: {
        stockQty: newQty,
        available: product.trackStock ? newQty > 0 : product.available,
      },
    })

    const movement = await tx.stockMovement.create({
      data: {
        tenantId: actor.tenantId,
        productId: product.id,
        type: input.type,
        quantityDelta: actualDelta,
        previousQty: product.stockQty,
        newQty,
        reason: sanitizeText(input.reason, 300),
        actorUserId: actor.userId,
      },
    })

    return { product: updated, movement }
  })

  publishRealtimeEvent(actor.tenantId, "stock.updated", {
    productId: result.product.id,
    name: result.product.name,
    stockQty: result.product.stockQty,
  })

  if (result.product.trackStock && result.product.stockQty <= result.product.minStockQty) {
    await createNotification({
      tenantId: actor.tenantId,
      type: "STOCK_LOW",
      title: `Estoque baixo: ${result.product.name}`,
      body: `Restam ${result.product.stockQty} unidades (mínimo: ${result.product.minStockQty}).`,
      link: "/products",
    })
    publishRealtimeEvent(actor.tenantId, "stock.low", {
      productId: result.product.id,
      name: result.product.name,
      stockQty: result.product.stockQty,
      minStockQty: result.product.minStockQty,
    })
  }

  return result
}

export async function listStockMovements(tenantId: string, productId?: string) {
  return prisma.stockMovement.findMany({
    where: {
      tenantId,
      ...(productId ? { productId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      product: { select: { id: true, name: true, sku: true } },
      actor: { select: { id: true, name: true } },
    },
  })
}

// =============================================================================
// MODIFIER GROUPS & COMBOS
// =============================================================================

export async function listModifierGroups(tenantId: string) {
  const groups = await prisma.modifierGroup.findMany({
    where: { tenantId },
    orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
    include: {
      modifiers: { orderBy: { displayOrder: "asc" } },
      _count: { select: { products: true } },
    },
  })
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    minSelection: g.minSelection,
    maxSelection: g.maxSelection,
    required: g.required,
    active: g.active,
    productsCount: g._count.products,
    modifiers: g.modifiers.map((m) => ({
      id: m.id,
      name: m.name,
      priceDeltaCents: decimalToCents(m.priceDelta),
      maxQuantity: m.maxQuantity,
      active: m.active,
    })),
  }))
}

export async function createModifierGroup(
  actor: ActorContext,
  input: {
    name: string
    description?: string | null
    minSelection?: number
    maxSelection?: number
    required?: boolean
    modifiers: Array<{ name: string; priceDeltaCents: number; maxQuantity?: number }>
  }
) {
  const minSel = Math.max(0, input.minSelection ?? (input.required ? 1 : 0))
  const maxSel = Math.max(minSel || 1, input.maxSelection ?? 5)

  return prisma.modifierGroup.create({
    data: {
      tenantId: actor.tenantId,
      name: sanitizeText(input.name, 100),
      description: input.description ? sanitizeText(input.description, 300) : null,
      minSelection: minSel,
      maxSelection: maxSel,
      required: input.required ?? minSel > 0,
      modifiers: {
        create: input.modifiers.map((m, idx) => ({
          tenantId: actor.tenantId,
          name: sanitizeText(m.name, 100),
          priceDelta: centsToDecimal(Math.max(0, m.priceDeltaCents)),
          maxQuantity: Math.max(1, m.maxQuantity ?? 1),
          displayOrder: idx + 1,
        })),
      },
    },
    include: { modifiers: true },
  })
}

export async function listCombos(tenantId: string) {
  const combos = await prisma.combo.findMany({
    where: { tenantId },
    orderBy: [{ displayOrder: "asc" }, { createdAt: "desc" }],
    include: {
      category: { select: { id: true, name: true } },
      items: {
        include: {
          product: { select: { id: true, name: true, emoji: true, price: true } },
        },
      },
    },
  })
  return combos.map((c) => ({
    id: c.id,
    name: c.name,
    description: c.description,
    imageUrl: c.imageUrl,
    categoryId: c.categoryId,
    categoryName: c.category?.name ?? "Combos",
    priceCents: decimalToCents(c.price),
    active: c.active,
    available: c.available,
    items: c.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productName: i.product.name,
      emoji: i.product.emoji,
      quantity: i.quantity,
      notes: i.notes,
    })),
  }))
}

export async function createCombo(
  actor: ActorContext,
  input: {
    name: string
    description?: string | null
    categoryId?: string | null
    imageUrl?: string | null
    priceCents: number
    items: Array<{ productId: string; quantity: number; notes?: string }>
  }
) {
  if (input.items.length === 0) {
    throw new ValidationError("O combo deve conter pelo menos um produto.")
  }

  const productIds = input.items.map((i) => i.productId)
  const validProducts = await prisma.product.findMany({
    where: { id: { in: productIds }, tenantId: actor.tenantId, deletedAt: null },
    select: { id: true },
  })
  if (validProducts.length !== new Set(productIds).size) {
    throw new ValidationError("Um ou mais produtos do combo não pertencem a esta loja.")
  }

  return prisma.combo.create({
    data: {
      tenantId: actor.tenantId,
      storeId: actor.storeId,
      categoryId: input.categoryId || null,
      name: sanitizeText(input.name, 120),
      description: input.description ? sanitizeText(input.description, 500) : null,
      imageUrl: input.imageUrl || null,
      price: centsToDecimal(Math.max(0, input.priceCents)),
      items: {
        create: input.items.map((i) => ({
          productId: i.productId,
          quantity: Math.max(1, i.quantity),
          notes: i.notes || null,
        })),
      },
    },
    include: { items: true },
  })
}
