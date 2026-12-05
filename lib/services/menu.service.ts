import {
  CartStatus,
  FulfillmentType,
  HandoffStatus,
  MenuPublicationStatus,
  OrderOrigin,
  OrderStatus,
  PaymentMethod,
  Prisma,
} from "@prisma/client"
import { prisma, centsToDecimal, decimalToCents } from "../prisma"
import { generateReferenceCode, sha256 } from "../security/crypto"
import { getAppUrl } from "../env"
import { normalizePhone, sanitizeText, slugify } from "../utils/format"
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors"
import type { ActorContext } from "../auth/session"
import { createOrderInTransaction, serializeOrder } from "./orders.service"
import { createNotification, recordAuditLog } from "./audit.service"
import { publishRealtimeEvent } from "../realtime/event-bus"

function getCartTtlMs(): number {
  const mins = Number.parseInt(process.env.CART_TTL_MINUTES || "120", 10)
  return (Number.isFinite(mins) && mins > 0 ? mins : 120) * 60 * 1000
}

function getHandoffTtlMs(): number {
  const mins = Number.parseInt(process.env.HANDOFF_TTL_MINUTES || "15", 10)
  return (Number.isFinite(mins) && mins > 0 ? mins : 15) * 60 * 1000
}

const EDITABLE_CART_STATUSES = new Set<CartStatus>([
  CartStatus.ACTIVE,
  CartStatus.READY,
  CartStatus.EDIT_REQUESTED,
  CartStatus.AWAITING_WHATSAPP,
])

function assertCartSession(
  cart: { sessionId: string },
  sessionId: string | null | undefined,
  requireSession = false
): void {
  if (requireSession && !sessionId) {
    throw new ForbiddenError("Sessão da sacola obrigatória.")
  }
  if (sessionId && cart.sessionId !== sessionId) {
    throw new NotFoundError("Sacola não encontrada para esta sessão.")
  }
}

function assertCartEditable(cart: { status: CartStatus; expiresAt: Date }): void {
  if (cart.expiresAt <= new Date()) {
    throw new ValidationError("Sua sacola expirou. Monte uma nova sacola no cardápio.")
  }
  if (!EDITABLE_CART_STATUSES.has(cart.status)) {
    throw new ValidationError("Esta sacola não pode mais ser editada.")
  }
}

// =============================================================================
// ADMIN: E-CARDÁPIO MANAGEMENT & ANALYTICS FUNNEL
// =============================================================================

export async function getMenuManagementDashboard(tenantId: string, storeId?: string) {
  const stores = await prisma.store.findMany({
    where: { tenantId, deletedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, slug: true },
  })
  const store = await prisma.store.findFirst({
    where: {
      tenantId,
      deletedAt: null,
      ...(storeId ? { id: storeId } : {}),
    },
    orderBy: { createdAt: "asc" },
  })
  if (!store) throw new NotFoundError("Nenhuma loja cadastrada para este ambiente.")

  let settings = await prisma.menuSettings.findUnique({
    where: { storeId: store.id },
  })

  if (!settings) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    settings = await prisma.menuSettings.create({
      data: {
        tenantId,
        storeId: store.id,
        slug: tenant?.slug || `loja-${store.id.slice(0, 6)}`,
        title: store.name,
        whatsappPhone: store.whatsappNumber,
        publicationStatus: MenuPublicationStatus.DRAFT,
      },
    })
  }

  const [
    activeProducts,
    unavailableProducts,
    categoriesCount,
    combosCount,
    digitalMenuOrders,
    cartsStarted,
    cartsHandedOff,
    cartsConfirmed,
    menuViews,
  ] = await Promise.all([
    prisma.product.count({ where: { tenantId, deletedAt: null, active: true, available: true } }),
    prisma.product.count({ where: { tenantId, deletedAt: null, active: true, available: false } }),
    prisma.category.count({ where: { tenantId, deletedAt: null, active: true } }),
    prisma.combo.count({ where: { tenantId, active: true } }),
    prisma.order.count({ where: { tenantId, deletedAt: null, origin: OrderOrigin.DIGITAL_MENU } }),
    prisma.cart.count({ where: { tenantId } }),
    prisma.cartHandoff.count({ where: { tenantId } }),
    prisma.cart.count({ where: { tenantId, status: CartStatus.CONFIRMED } }),
    prisma.menuEvent.count({ where: { tenantId, eventType: "menu_viewed" } }),
  ])

  const appUrl = getAppUrl()
  const publicUrl = `${appUrl}/menu/${settings.slug}`

  return {
    stores,
    settings: {
      id: settings.id,
      storeId: settings.storeId,
      slug: settings.slug,
      title: settings.title,
      description: settings.description,
      logoUrl: settings.logoUrl,
      bannerUrl: settings.bannerUrl,
      bannerText: settings.bannerText,
      accentColor: settings.accentColor,
      publicationStatus: settings.publicationStatus,
      openingHoursText: settings.openingHoursText,
      whatsappPhone: settings.whatsappPhone || store.whatsappNumber || "",
      showCategories: settings.showCategories,
      deliveryFeeCents: decimalToCents(store.deliveryFee),
      deliveryEnabled: store.deliveryEnabled,
      pickupEnabled: store.pickupEnabled,
      isOpen: store.isOpen,
      publicUrl,
    },
    metrics: {
      activeProducts,
      unavailableProducts,
      categoriesCount,
      combosCount,
      digitalMenuOrders,
      menuViews,
      cartsStarted,
      cartsHandedOff,
      cartsConfirmed,
      handoffRatePct:
        cartsStarted > 0 ? Math.round((cartsHandedOff / cartsStarted) * 1000) / 10 : 0,
      conversionRatePct:
        cartsStarted > 0 ? Math.round((cartsConfirmed / cartsStarted) * 1000) / 10 : 0,
    },
  }
}

export async function updateMenuSettings(
  actor: ActorContext,
  input: {
    storeId?: string
    slug?: string
    title?: string
    description?: string | null
    logoUrl?: string | null
    bannerUrl?: string | null
    bannerText?: string | null
    accentColor?: string
    publicationStatus?: MenuPublicationStatus
    openingHoursText?: string | null
    whatsappPhone?: string | null
    showCategories?: boolean
  }
) {
  const store = await prisma.store.findFirst({
    where: {
      tenantId: actor.tenantId,
      deletedAt: null,
      ...(input.storeId ? { id: input.storeId } : {}),
    },
    orderBy: { createdAt: "asc" },
  })
  if (!store) throw new NotFoundError("Loja não encontrada.")

  const existing = await prisma.menuSettings.findUnique({
    where: { storeId: store.id },
  })
  if (!existing) throw new NotFoundError("Configuração do cardápio não encontrada.")

  const nextSlug = input.slug ? slugify(input.slug) : existing.slug
  if (!nextSlug || nextSlug.length < 3) {
    throw new ValidationError("O slug público deve ter pelo menos 3 caracteres.")
  }

  if (nextSlug !== existing.slug) {
    const conflict = await prisma.menuSettings.findUnique({ where: { slug: nextSlug } })
    if (conflict && conflict.id !== existing.id) {
      throw new ConflictError("Este endereço (slug) já está em uso por outro estabelecimento.")
    }
  }

  const nextTitle = input.title ? sanitizeText(input.title, 120) : existing.title
  const nextWhatsapp =
    input.whatsappPhone !== undefined
      ? normalizePhone(input.whatsappPhone || "")
      : existing.whatsappPhone || store.whatsappNumber || ""

  // PRD rule: Publication requires minimum commercial config + active products
  if (input.publicationStatus === MenuPublicationStatus.PUBLISHED) {
    if (!nextTitle.trim()) {
      throw new ValidationError("Defina o título do estabelecimento antes de publicar.")
    }
    if (!nextWhatsapp) {
      throw new ValidationError("Configure o número do WhatsApp antes de publicar o E-Cardápio.")
    }
    const activeCount = await prisma.product.count({
      where: { tenantId: actor.tenantId, deletedAt: null, active: true },
    })
    if (activeCount === 0) {
      throw new ValidationError("Cadastre pelo menos 1 produto ativo antes de publicar.")
    }
  }

  const updated = await prisma.menuSettings.update({
    where: { id: existing.id },
    data: {
      slug: nextSlug,
      title: nextTitle,
      ...(input.description !== undefined
        ? { description: input.description ? sanitizeText(input.description, 500) : null }
        : {}),
      ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
      ...(input.bannerUrl !== undefined ? { bannerUrl: input.bannerUrl } : {}),
      ...(input.bannerText !== undefined
        ? { bannerText: input.bannerText ? sanitizeText(input.bannerText, 180) : null }
        : {}),
      ...(input.accentColor !== undefined ? { accentColor: input.accentColor } : {}),
      ...(input.publicationStatus !== undefined
        ? { publicationStatus: input.publicationStatus }
        : {}),
      ...(input.openingHoursText !== undefined
        ? { openingHoursText: input.openingHoursText }
        : {}),
      whatsappPhone: nextWhatsapp || null,
      ...(input.showCategories !== undefined
        ? { showCategories: input.showCategories }
        : {}),
    },
  })

  publishRealtimeEvent(actor.tenantId, "menu.updated", {
    slug: updated.slug,
    publicationStatus: updated.publicationStatus,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "MENU_SETTINGS_UPDATED",
    entityType: "MENU_SETTINGS",
    entityId: updated.id,
    ipAddress: actor.ipAddress,
    metadata: { slug: updated.slug, publicationStatus: updated.publicationStatus },
  })

  return updated
}

// =============================================================================
// PUBLIC: STOREFRONT CATALOG (Strict Tenant Isolation by Slug)
// =============================================================================

export async function getPublicMenuBySlug(
  slug: string,
  options?: {
    allowPreview?: boolean
    previewActorTenantId?: string | null
    previewIsSuperAdmin?: boolean
    sessionId?: string
  }
) {
  const settings = await prisma.menuSettings.findUnique({
    where: { slug: slug.trim().toLowerCase() },
    include: {
      tenant: { select: { id: true, name: true, status: true, brandColor: true } },
      store: true,
    },
  })

  if (
    !settings ||
    settings.tenant.status === "SUSPENDED" ||
    settings.tenant.status === "CANCELLED"
  ) {
    throw new NotFoundError("Cardápio não encontrado.")
  }

  const canPreview = Boolean(
    options?.allowPreview &&
      (options.previewIsSuperAdmin ||
        (options.previewActorTenantId &&
          options.previewActorTenantId === settings.tenantId))
  )

  const isPublished = settings.publicationStatus === MenuPublicationStatus.PUBLISHED
  if (!isPublished && !canPreview) {
    return {
      available: false,
      publicationStatus: settings.publicationStatus,
      store: {
        title: settings.title,
        description: settings.description,
        logoUrl: settings.logoUrl,
        accentColor: settings.accentColor,
        openingHoursText: settings.openingHoursText,
      },
      categories: [],
      products: [],
      combos: [],
    }
  }

  const storeScope = { OR: [{ storeId: null }, { storeId: settings.storeId }] }
  const [categories, products, combos] = await Promise.all([
    prisma.category.findMany({
      where: { tenantId: settings.tenantId, deletedAt: null, active: true, ...storeScope },
      orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
    }),
    prisma.product.findMany({
      where: { tenantId: settings.tenantId, deletedAt: null, active: true, ...storeScope },
      orderBy: [{ featured: "desc" }, { displayOrder: "asc" }, { name: "asc" }],
      include: {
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
      },
    }),
    prisma.combo.findMany({
      where: { tenantId: settings.tenantId, active: true, available: true, ...storeScope },
      orderBy: { displayOrder: "asc" },
      include: {
        items: { include: { product: { select: { id: true, name: true, emoji: true } } } },
      },
    }),
  ])

  // Record real menu_viewed analytics event
  if (!canPreview) {
    void prisma.menuEvent
      .create({
        data: {
          tenantId: settings.tenantId,
          menuSlug: settings.slug,
          eventType: "menu_viewed",
          sessionId: options?.sessionId ?? null,
        },
      })
      .catch(() => undefined)
  }

  return {
    available: true,
    publicationStatus: settings.publicationStatus,
    store: {
      slug: settings.slug,
      title: settings.title,
      description: settings.description,
      logoUrl: settings.logoUrl,
      bannerUrl: settings.bannerUrl,
      bannerText: settings.bannerText,
      accentColor: settings.accentColor,
      openingHoursText: settings.openingHoursText,
      isOpen: settings.store.isOpen && settings.store.onlineOrdersEnabled,
      deliveryEnabled: settings.store.deliveryEnabled,
      pickupEnabled: settings.store.pickupEnabled,
      deliveryFeeCents: decimalToCents(settings.store.deliveryFee),
      minOrderCents: decimalToCents(settings.store.minOrderAmount),
      whatsappConfigured: Boolean(settings.whatsappPhone || settings.store.whatsappNumber),
      showCategories: settings.showCategories,
    },
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
    })),
    products: products
      .filter((p) => {
        const ch = Array.isArray(p.channels) ? (p.channels as string[]) : ["DIGITAL_MENU"]
        return ch.includes("DIGITAL_MENU")
      })
      .map((p) => ({
        id: p.id,
        categoryId: p.categoryId,
        name: p.name,
        description: p.description,
        imageUrl: p.imageUrl,
        emoji: p.emoji,
        priceCents: decimalToCents(p.price),
        promoPriceCents: p.promoPrice ? decimalToCents(p.promoPrice) : null,
        effectivePriceCents: p.promoPrice
          ? decimalToCents(p.promoPrice)
          : decimalToCents(p.price),
        available: p.available && (!p.trackStock || p.stockQty > 0),
        featured: p.featured,
        prepTimeMinutes: p.prepTimeMinutes,
        variants: p.variants.map((v) => ({
          id: v.id,
          groupName: v.groupName,
          name: v.name,
          priceDeltaCents: decimalToCents(v.priceDelta),
        })),
        modifierGroups: p.modifierGroups
          .filter((pmg) => pmg.modifierGroup.active)
          .map((pmg) => ({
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
      })),
    combos: combos.map((c) => ({
      id: c.id,
      categoryId: c.categoryId,
      name: c.name,
      description: c.description,
      imageUrl: c.imageUrl,
      priceCents: decimalToCents(c.price),
      items: c.items.map((i) => ({
        productId: i.productId,
        name: i.product.name,
        emoji: i.product.emoji,
        quantity: i.quantity,
      })),
    })),
  }
}

// =============================================================================
// PUBLIC: SERVER-SIDE CART ENGINE (Backend as Single Source of Truth)
// =============================================================================

async function recalculateAndSerializeCart(cartId: string) {
  const cart = await prisma.cart.findUnique({
    where: { id: cartId },
    include: {
      store: true,
      items: {
        orderBy: { createdAt: "asc" },
        include: { modifiers: true },
      },
    },
  })
  if (!cart) throw new NotFoundError("Sacola não encontrada.")

  const subtotalCents = cart.items.reduce(
    (sum, item) => sum + decimalToCents(item.totalPrice),
    0
  )
  const feesCents =
    cart.fulfillmentType === FulfillmentType.DELIVERY && subtotalCents > 0
      ? decimalToCents(cart.store.deliveryFee)
      : 0
  const discountCents = Math.min(subtotalCents, decimalToCents(cart.discount))
  const totalCents = Math.max(0, subtotalCents + feesCents - discountCents)

  const updated = await prisma.cart.update({
    where: { id: cart.id },
    data: {
      subtotal: centsToDecimal(subtotalCents),
      fees: centsToDecimal(feesCents),
      total: centsToDecimal(totalCents),
    },
    include: {
      items: {
        orderBy: { createdAt: "asc" },
        include: { modifiers: true },
      },
    },
  })

  return {
    id: updated.id,
    tenantId: updated.tenantId,
    sessionId: updated.sessionId,
    conversationId: updated.conversationId,
    referenceCode: updated.referenceCode,
    status: updated.status,
    fulfillmentType: updated.fulfillmentType,
    deliveryAddress: updated.deliveryAddressJson,
    customerName: updated.customerName,
    customerPhone: updated.customerPhone,
    paymentMethod: updated.paymentMethod,
    subtotalCents: decimalToCents(updated.subtotal),
    feesCents: decimalToCents(updated.fees),
    discountCents: decimalToCents(updated.discount),
    totalCents: decimalToCents(updated.total),
    currency: updated.currency,
    orderId: updated.orderId,
    expiresAt: updated.expiresAt.toISOString(),
    items: updated.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productNameSnapshot,
      variantName: item.variantNameSnapshot,
      quantity: item.quantity,
      unitPriceCents: decimalToCents(item.unitPrice),
      modifiersTotalCents: decimalToCents(item.modifiersTotal),
      totalCents: decimalToCents(item.totalPrice),
      observations: item.observations,
      modifiers: item.modifiers.map((m) => ({
        id: m.modifierId,
        name: m.modifierNameSnapshot,
        priceCents: decimalToCents(m.priceSnapshot),
        quantity: m.quantity,
      })),
    })),
  }
}

export async function createOrGetPublicCart(input: {
  menuSlug: string
  sessionId: string
  conversationId?: string | null
}) {
  const settings = await prisma.menuSettings.findUnique({
    where: { slug: input.menuSlug.trim().toLowerCase() },
  })
  if (!settings || settings.publicationStatus !== MenuPublicationStatus.PUBLISHED) {
    throw new NotFoundError("Cardápio indisponível.")
  }

  let validConvId: string | null = null
  if (input.conversationId) {
    const conv = await prisma.whatsAppConversation.findFirst({
      where: { id: input.conversationId, tenantId: settings.tenantId },
    })
    if (conv) validConvId = conv.id
  }

  const existing = await prisma.cart.findFirst({
    where: {
      tenantId: settings.tenantId,
      sessionId: input.sessionId,
      status: { in: [CartStatus.ACTIVE, CartStatus.READY, CartStatus.EDIT_REQUESTED] },
      expiresAt: { gt: new Date() },
    },
    orderBy: { updatedAt: "desc" },
  })

  if (existing) {
    if (validConvId && !existing.conversationId) {
      await prisma.cart.update({
        where: { id: existing.id },
        data: { conversationId: validConvId },
      })
    }
    return recalculateAndSerializeCart(existing.id)
  }

  const cart = await prisma.cart.create({
    data: {
      tenantId: settings.tenantId,
      storeId: settings.storeId,
      sessionId: input.sessionId,
      conversationId: validConvId,
      status: CartStatus.ACTIVE,
      expiresAt: new Date(Date.now() + getCartTtlMs()),
    },
  })

  await prisma.menuEvent.create({
    data: {
      tenantId: settings.tenantId,
      menuSlug: settings.slug,
      cartId: cart.id,
      eventType: "cart_created",
      sessionId: input.sessionId,
    },
  })

  return recalculateAndSerializeCart(cart.id)
}

export async function getPublicCart(
  cartId: string,
  sessionId?: string | null,
  options?: { requireSession?: boolean }
) {
  const cart = await prisma.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new NotFoundError("Sacola não encontrada.")
  assertCartSession(cart, sessionId, options?.requireSession)
  if (cart.expiresAt <= new Date() && cart.status !== CartStatus.CONFIRMED) {
    await prisma.cart.update({
      where: { id: cart.id },
      data: { status: CartStatus.EXPIRED },
    })
  }
  return recalculateAndSerializeCart(cart.id)
}

export async function addItemToCart(
  cartId: string,
  input: {
    sessionId?: string
    productId: string
    variantId?: string | null
    quantity: number
    modifierSelections?: Array<{ modifierId: string; quantity?: number }>
    observations?: string | null
  },
  options?: { requireSession?: boolean }
) {
  const cart = await prisma.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new NotFoundError("Sacola não encontrada.")
  assertCartSession(cart, input.sessionId, options?.requireSession)
  if (cart.expiresAt <= new Date()) {
    await prisma.cart.update({ where: { id: cart.id }, data: { status: CartStatus.EXPIRED } })
    throw new ValidationError("Sua sacola expirou. Monte uma nova sacola no cardápio.")
  }
  assertCartEditable(cart)
  if (!Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > 50) {
    throw new ValidationError("Quantidade inválida (1 a 50).")
  }

  // Strictly scope product to cart.tenantId!
  const product = await prisma.product.findFirst({
    where: {
      id: input.productId,
      tenantId: cart.tenantId,
      deletedAt: null,
      active: true,
    },
    include: {
      variants: { where: { active: true } },
      modifierGroups: {
        include: {
          modifierGroup: {
            include: { modifiers: { where: { active: true } } },
          },
        },
      },
    },
  })

  if (!product) {
    throw new ValidationError("Produto não encontrado neste estabelecimento.")
  }
  if (!product.available || (product.trackStock && product.stockQty < input.quantity)) {
    throw new ValidationError(`"${product.name}" está indisponível no momento.`)
  }

  const basePriceCents = product.promoPrice
    ? decimalToCents(product.promoPrice)
    : decimalToCents(product.price)

  let variantDeltaCents = 0
  let variantName: string | null = null
  if (input.variantId) {
    const variant = product.variants.find((v) => v.id === input.variantId)
    if (!variant) throw new ValidationError("Opção/variante selecionada inválida.")
    variantDeltaCents = decimalToCents(variant.priceDelta)
    variantName = variant.name
  }

  // Validate required & min/max modifier group rules on the SERVER!
  const selections = input.modifierSelections ?? []
  const allowedModifierMap = new Map<
    string,
    { id: string; groupId: string; name: string; priceCents: number; maxQty: number }
  >()
  for (const pmg of product.modifierGroups) {
    for (const mod of pmg.modifierGroup.modifiers) {
      allowedModifierMap.set(mod.id, {
        id: mod.id,
        groupId: pmg.modifierGroup.id,
        name: mod.name,
        priceCents: decimalToCents(mod.priceDelta),
        maxQty: mod.maxQuantity,
      })
    }
  }

  const groupSelectionCounts = new Map<string, number>()
  const resolvedModifiers: Array<{
    modifierId: string
    name: string
    priceCents: number
    quantity: number
  }> = []

  // Deduplicate repeated modifierIds so maxQuantity cannot be bypassed
  const mergedSelections = new Map<string, number>()
  for (const sel of selections) {
    mergedSelections.set(
      sel.modifierId,
      (mergedSelections.get(sel.modifierId) ?? 0) + (sel.quantity ?? 1)
    )
  }

  for (const [modifierId, rawQty] of mergedSelections.entries()) {
    const mod = allowedModifierMap.get(modifierId)
    if (!mod) {
      throw new ValidationError("Adicional inválido para este produto.")
    }
    if (rawQty > mod.maxQty) {
      throw new ValidationError(
        `Quantidade máxima de "${mod.name}" é ${mod.maxQty}.`
      )
    }
    const qty = Math.max(1, Math.min(mod.maxQty, rawQty))
    groupSelectionCounts.set(
      mod.groupId,
      (groupSelectionCounts.get(mod.groupId) ?? 0) + qty
    )
    resolvedModifiers.push({
      modifierId: mod.id,
      name: mod.name,
      priceCents: mod.priceCents,
      quantity: qty,
    })
  }

  for (const pmg of product.modifierGroups) {
    const g = pmg.modifierGroup
    if (!g.active) continue
    const selectedCount = groupSelectionCounts.get(g.id) ?? 0
    const requiredMin = g.required ? Math.max(1, g.minSelection) : g.minSelection
    if (selectedCount < requiredMin) {
      throw new ValidationError(
        `Selecione pelo menos ${requiredMin} opção(ões) em "${g.name}".`
      )
    }
    if (selectedCount > g.maxSelection) {
      throw new ValidationError(
        `Selecione no máximo ${g.maxSelection} opção(ões) em "${g.name}".`
      )
    }
  }

  const unitPriceCents = basePriceCents + variantDeltaCents
  const modifiersTotalCents = resolvedModifiers.reduce(
    (sum, m) => sum + m.priceCents * m.quantity,
    0
  )
  const itemTotalCents = (unitPriceCents + modifiersTotalCents) * input.quantity

  await prisma.cartItem.create({
    data: {
      cartId: cart.id,
      productId: product.id,
      variantId: input.variantId ?? null,
      productNameSnapshot: product.name,
      variantNameSnapshot: variantName,
      quantity: input.quantity,
      unitPrice: centsToDecimal(unitPriceCents),
      modifiersTotal: centsToDecimal(modifiersTotalCents),
      totalPrice: centsToDecimal(itemTotalCents),
      observations: input.observations ? sanitizeText(input.observations, 300) : null,
      modifiers: {
        create: resolvedModifiers.map((m) => ({
          modifierId: m.modifierId,
          modifierNameSnapshot: m.name,
          priceSnapshot: centsToDecimal(m.priceCents),
          quantity: m.quantity,
        })),
      },
    },
  })

  await prisma.cart.update({
    where: { id: cart.id },
    data: {
      status: CartStatus.ACTIVE,
      expiresAt: new Date(Date.now() + getCartTtlMs()),
    },
  })

  return recalculateAndSerializeCart(cart.id)
}

export async function updateCartItem(
  cartId: string,
  itemId: string,
  input: { quantity?: number; observations?: string | null },
  options?: { sessionId?: string | null; requireSession?: boolean }
) {
  const cart = await prisma.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new NotFoundError("Sacola não encontrada.")
  assertCartSession(cart, options?.sessionId, options?.requireSession)
  assertCartEditable(cart)

  const item = await prisma.cartItem.findFirst({
    where: { id: itemId, cartId },
  })
  if (!item) throw new NotFoundError("Item não encontrado na sacola.")

  if (input.quantity !== undefined && input.quantity <= 0) {
    await prisma.cartItem.delete({ where: { id: item.id } })
    return recalculateAndSerializeCart(cartId)
  }

  const qty = input.quantity ?? item.quantity
  const unitCents = decimalToCents(item.unitPrice)
  const modsCents = decimalToCents(item.modifiersTotal)
  const nextTotal = (unitCents + modsCents) * qty

  await prisma.cartItem.update({
    where: { id: item.id },
    data: {
      quantity: qty,
      totalPrice: centsToDecimal(nextTotal),
      ...(input.observations !== undefined
        ? { observations: input.observations ? sanitizeText(input.observations, 300) : null }
        : {}),
    },
  })

  return recalculateAndSerializeCart(cartId)
}

export async function removeCartItem(
  cartId: string,
  itemId: string,
  options?: { sessionId?: string | null; requireSession?: boolean }
) {
  const cart = await prisma.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new NotFoundError("Sacola não encontrada.")
  assertCartSession(cart, options?.sessionId, options?.requireSession)
  assertCartEditable(cart)

  const item = await prisma.cartItem.findFirst({
    where: { id: itemId, cartId },
  })
  if (!item) throw new NotFoundError("Item não encontrado na sacola.")
  await prisma.cartItem.delete({ where: { id: item.id } })
  return recalculateAndSerializeCart(cartId)
}

export async function updateCartCheckoutDetails(
  cartId: string,
  input: {
    sessionId?: string
    fulfillmentType?: FulfillmentType
    deliveryAddress?: Record<string, unknown> | null
    customerName?: string | null
    customerPhone?: string | null
    paymentMethod?: PaymentMethod
  },
  options?: { requireSession?: boolean }
) {
  const cart = await prisma.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new NotFoundError("Sacola não encontrada.")
  assertCartSession(cart, input.sessionId, options?.requireSession)
  assertCartEditable(cart)

  await prisma.cart.update({
    where: { id: cart.id },
    data: {
      ...(input.fulfillmentType ? { fulfillmentType: input.fulfillmentType } : {}),
      ...(input.deliveryAddress !== undefined
        ? {
            deliveryAddressJson: (input.deliveryAddress ??
              Prisma.JsonNull) as Prisma.InputJsonValue,
          }
        : {}),
      ...(input.customerName !== undefined
        ? { customerName: input.customerName ? sanitizeText(input.customerName, 120) : null }
        : {}),
      ...(input.customerPhone !== undefined
        ? { customerPhone: input.customerPhone ? input.customerPhone.trim() : null }
        : {}),
      ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
    },
  })

  return recalculateAndSerializeCart(cart.id)
}

/**
 * Revalidates EVERY item in cart against live PostgreSQL catalog.
 * Detects price drifts and unavailable items (PRD Sections 9.3, 9.4, 15.8).
 */
export async function validateCartOnServer(
  cartId: string,
  options?: { sessionId?: string | null; requireSession?: boolean }
) {
  const cart = await prisma.cart.findUnique({
    where: { id: cartId },
    include: {
      store: true,
      items: { include: { modifiers: true } },
    },
  })
  if (!cart) throw new NotFoundError("Sacola não encontrada.")
  assertCartSession(cart, options?.sessionId, options?.requireSession)

  if (cart.expiresAt <= new Date()) {
    await prisma.cart.update({ where: { id: cart.id }, data: { status: CartStatus.EXPIRED } })
    return {
      valid: false,
      expired: true,
      unavailableItems: [],
      priceChanges: [],
      minOrderShortfallCents: 0,
      cart: await recalculateAndSerializeCart(cart.id),
    }
  }

  if (cart.items.length === 0) {
    throw new ValidationError("Sua sacola está vazia.")
  }

  // Batch fetch products & modifiers (eliminates N+1 queries)
  const productIds = Array.from(new Set(cart.items.map((i) => i.productId)))
  const modifierIds = Array.from(
    new Set(cart.items.flatMap((i) => i.modifiers.map((m) => m.modifierId)))
  )
  const [liveProducts, liveModifiers] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: productIds }, tenantId: cart.tenantId, deletedAt: null },
      include: { variants: true },
    }),
    modifierIds.length > 0
      ? prisma.modifier.findMany({
          where: { id: { in: modifierIds } },
        })
      : Promise.resolve([]),
  ])
  const productMap = new Map(liveProducts.map((p) => [p.id, p]))
  const modifierMap = new Map(liveModifiers.map((m) => [m.id, m]))

  const unavailableItems: Array<{ itemId: string; productName: string; reason: string }> = []
  const priceChanges: Array<{
    itemId: string
    productName: string
    previousUnitCents: number
    currentUnitCents: number
  }> = []

  for (const item of cart.items) {
    const product = productMap.get(item.productId)
    if (!product || !product.active || !product.available) {
      unavailableItems.push({
        itemId: item.id,
        productName: item.productNameSnapshot,
        reason: "Produto indisponível ou removido do cardápio",
      })
      continue
    }
    if (product.trackStock && product.stockQty < item.quantity) {
      unavailableItems.push({
        itemId: item.id,
        productName: product.name,
        reason: `Estoque insuficiente (disponível: ${product.stockQty})`,
      })
      continue
    }

    let variantDeltaCents = 0
    if (item.variantId) {
      const variant = product.variants.find((v) => v.id === item.variantId && v.active)
      if (!variant) {
        unavailableItems.push({
          itemId: item.id,
          productName: product.name,
          reason: `Opção "${item.variantNameSnapshot || "selecionada"}" não está mais disponível`,
        })
        continue
      }
      variantDeltaCents = decimalToCents(variant.priceDelta)
    }

    let liveModsTotalCents = 0
    let missingModifier: string | null = null
    for (const cm of item.modifiers) {
      const liveMod = modifierMap.get(cm.modifierId)
      if (!liveMod || !liveMod.active) {
        missingModifier = cm.modifierNameSnapshot
        break
      }
      liveModsTotalCents += decimalToCents(liveMod.priceDelta) * cm.quantity
    }
    if (missingModifier) {
      unavailableItems.push({
        itemId: item.id,
        productName: product.name,
        reason: `Adicional "${missingModifier}" indisponível`,
      })
      continue
    }

    const liveBase = product.promoPrice
      ? decimalToCents(product.promoPrice)
      : decimalToCents(product.price)
    const liveUnit = liveBase + variantDeltaCents
    const snapshotUnit = decimalToCents(item.unitPrice)
    const snapshotModsTotal = decimalToCents(item.modifiersTotal)

    if (liveUnit !== snapshotUnit || liveModsTotalCents !== snapshotModsTotal) {
      priceChanges.push({
        itemId: item.id,
        productName: product.name,
        previousUnitCents: snapshotUnit + snapshotModsTotal,
        currentUnitCents: liveUnit + liveModsTotalCents,
      })
      await prisma.cartItem.update({
        where: { id: item.id },
        data: {
          unitPrice: centsToDecimal(liveUnit),
          modifiersTotal: centsToDecimal(liveModsTotalCents),
          totalPrice: centsToDecimal((liveUnit + liveModsTotalCents) * item.quantity),
        },
      })
    }
  }

  const serialized = await recalculateAndSerializeCart(cart.id)
  const minOrderCents = decimalToCents(cart.store.minOrderAmount)
  const minOrderShortfallCents =
    minOrderCents > 0 && serialized.subtotalCents < minOrderCents
      ? minOrderCents - serialized.subtotalCents
      : 0

  return {
    valid: unavailableItems.length === 0 && minOrderShortfallCents === 0,
    expired: false,
    needsReconfirmation: priceChanges.length > 0,
    minOrderShortfallCents,
    unavailableItems,
    priceChanges,
    cart: serialized,
  }
}

/**
 * Generates cryptographically secure handoff reference (`PF-XXXXXX`) and
 * prepares WhatsApp deep link WITHOUT creating an official order yet!
 */
export async function createCartHandoff(
  cartId: string,
  options?: { sessionId?: string | null; requireSession?: boolean }
) {
  const validation = await validateCartOnServer(cartId, options)
  if (validation.expired) {
    throw new ValidationError("Sua sacola expirou. Monte uma nova sacola.")
  }
  if (validation.minOrderShortfallCents > 0) {
    throw new ValidationError(
      `Pedido mínimo não atingido. Faltam R$ ${(validation.minOrderShortfallCents / 100)
        .toFixed(2)
        .replace(".", ",")}.`
    )
  }
  if (!validation.valid) {
    throw new ValidationError(
      `Há itens indisponíveis na sacola: ${validation.unavailableItems
        .map((u) => u.productName)
        .join(", ")}.`,
      validation.unavailableItems
    )
  }

  const cart = await prisma.cart.findUnique({
    where: { id: cartId },
    include: { store: { include: { menuSettings: true } } },
  })
  if (!cart) throw new NotFoundError("Sacola não encontrada.")
  assertCartSession(cart, options?.sessionId, options?.requireSession)

  if (cart.fulfillmentType === FulfillmentType.DELIVERY && !cart.store.deliveryEnabled) {
    throw new ValidationError("Entrega não está habilitada neste estabelecimento.")
  }
  if (cart.fulfillmentType === FulfillmentType.PICKUP && !cart.store.pickupEnabled) {
    throw new ValidationError("Retirada no balcão não está habilitada neste estabelecimento.")
  }

  const destPhone = normalizePhone(
    cart.store.menuSettings?.whatsappPhone || cart.store.whatsappNumber || ""
  )
  if (!destPhone) {
    throw new ValidationError(
      "O WhatsApp comercial deste estabelecimento ainda não foi configurado."
    )
  }

  const handoffExpiresAt = new Date(Date.now() + getHandoffTtlMs())
  let referenceCode = generateReferenceCode("PF")

  // Retry up to 3 times on rare referenceCode unique collision
  for (let attempt = 0; attempt < 3; attempt++) {
    referenceCode = generateReferenceCode("PF")
    const tokenHash = sha256(referenceCode)
    try {
      await prisma.$transaction(async (tx) => {
        // Expire any previous pending handoffs for this cart
        await tx.cartHandoff.updateMany({
          where: {
            cartId: cart.id,
            status: { in: [HandoffStatus.CREATED, HandoffStatus.RECEIVED] },
          },
          data: { status: HandoffStatus.EXPIRED },
        })

        await tx.cart.update({
          where: { id: cart.id },
          data: {
            referenceCode,
            status: CartStatus.AWAITING_WHATSAPP,
          },
        })

        await tx.cartHandoff.create({
          data: {
            cartId: cart.id,
            tenantId: cart.tenantId,
            tokenHash,
            referenceCode,
            whatsappConversationId: cart.conversationId,
            destinationPhone: destPhone,
            status: HandoffStatus.CREATED,
            expiresAt: handoffExpiresAt,
          },
        })

        await tx.menuEvent.create({
          data: {
            tenantId: cart.tenantId,
            menuSlug: cart.store.menuSettings?.slug || cart.store.slug,
            cartId: cart.id,
            eventType: "handoff_created",
            sessionId: cart.sessionId,
            metadataJson: { referenceCode },
          },
        })
      })
      break
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002" &&
        attempt < 2
      ) {
        continue
      }
      throw err
    }
  }

  // PRD 8.2: Never include prices or PII inside the WhatsApp URL!
  const prefilledMessage = `Olá! Quero finalizar meu pedido pelo Profiza. Referência: ${referenceCode}.`
  const whatsappUrl = `https://wa.me/${destPhone}?text=${encodeURIComponent(prefilledMessage)}`
  const whatsappWebUrl = `https://web.whatsapp.com/send?phone=${destPhone}&text=${encodeURIComponent(prefilledMessage)}`

  return {
    cartId: cart.id,
    referenceCode,
    status: CartStatus.AWAITING_WHATSAPP,
    expiresAt: handoffExpiresAt.toISOString(),
    prefilledMessage,
    whatsappUrl,
    whatsappWebUrl,
    priceChanges: validation.priceChanges,
  }
}

/**
 * Authoritative Cart -> Official Order Confirmation (idempotent!).
 * Invoked by WhatsApp Chatbot on explicit confirmation OR authenticated internal flow.
 */
export async function confirmCartToOrder(
  cartId: string,
  params: {
    expectedTenantId?: string
    senderPhone?: string | null
    conversationId?: string | null
    customerName?: string | null
    actorUserId?: string | null
    actorName?: string | null
    idempotencyKey?: string | null
  } = {}
) {
  const cart = await prisma.cart.findUnique({
    where: { id: cartId },
    include: {
      store: { include: { menuSettings: true } },
      items: { include: { modifiers: true } },
      handoffs: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  })
  if (!cart) throw new NotFoundError("Sacola não encontrada.")
  if (params.expectedTenantId && cart.tenantId !== params.expectedTenantId) {
    throw new ForbiddenError("Sacola não pertence ao ambiente atual.")
  }

  // Idempotency: if already confirmed, return existing official order without duplicating!
  if (cart.status === CartStatus.CONFIRMED && cart.orderId) {
    const existingOrder = await prisma.order.findFirst({
      where: { id: cart.orderId, tenantId: cart.tenantId },
      include: {
        assignedUser: { select: { id: true, name: true } },
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
        payments: true,
      },
    })
    if (existingOrder) {
      return { order: serializeOrder(existingOrder), deduplicated: true }
    }
  }

  if (cart.status === CartStatus.EXPIRED || cart.expiresAt <= new Date()) {
    throw new ValidationError("Esta sacola expirou e não pode mais ser confirmada.")
  }
  if (cart.status === CartStatus.CANCELLED || cart.status === CartStatus.INVALIDATED) {
    throw new ValidationError("Esta sacola foi cancelada ou invalidada.")
  }

  // Revalidate catalog prices & availability before creating order
  const validation = await validateCartOnServer(cart.id)
  if (!validation.valid) {
    throw new ValidationError(
      `Não foi possível confirmar: itens indisponíveis (${validation.unavailableItems
        .map((u) => u.productName)
        .join(", ")}).`
    )
  }

  const idemKey = params.idempotencyKey || `cart_confirm_${cart.id}`

  const { order, deduplicated, lowStockProducts } = await prisma.$transaction(
    async (tx) => {
      const created = await createOrderInTransaction(tx, {
        tenantId: cart.tenantId,
        actorUserId: params.actorUserId ?? null,
        actorName: params.actorName ?? "E-Cardápio / WhatsApp",
        input: {
          storeId: cart.storeId,
          customerId: cart.customerId,
          customerName:
            params.customerName || cart.customerName || "Cliente E-Cardápio",
          customerPhone: params.senderPhone || cart.customerPhone || null,
          conversationId: params.conversationId || cart.conversationId || null,
          cartId: cart.id,
          origin: OrderOrigin.DIGITAL_MENU,
          fulfillmentType: cart.fulfillmentType,
          deliveryAddress: (cart.deliveryAddressJson as Record<string, unknown> | null) ?? null,
          paymentMethod: cart.paymentMethod,
          deliveryFeeCents: validation.cart.feesCents,
          discountCents: validation.cart.discountCents,
          idempotencyKey: idemKey,
          initialStatus: OrderStatus.CONFIRMED,
          items: cart.items.map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            quantity: item.quantity,
            modifierIds: item.modifiers.map((m) => ({
              modifierId: m.modifierId,
              quantity: m.quantity,
            })),
            observations: item.observations,
          })),
        },
      })

      await tx.cart.update({
        where: { id: cart.id },
        data: {
          status: CartStatus.CONFIRMED,
          orderId: created.order.id,
          confirmedAt: new Date(),
        },
      })

      if (cart.handoffs[0]) {
        await tx.cartHandoff.update({
          where: { id: cart.handoffs[0].id },
          data: {
            status: HandoffStatus.CONSUMED,
            consumedAt: new Date(),
          },
        })
      }

      await tx.menuEvent.create({
        data: {
          tenantId: cart.tenantId,
          menuSlug: cart.store.menuSettings?.slug || cart.store.slug,
          cartId: cart.id,
          eventType: "order_confirmed",
          sessionId: cart.sessionId,
          metadataJson: { orderId: created.order.id, orderCode: created.order.code },
        },
      })

      return created
    }
  )

  const serialized = serializeOrder(order)
  if (!deduplicated) {
    publishRealtimeEvent(cart.tenantId, "order.created", { order: serialized })
    publishRealtimeEvent(cart.tenantId, "kitchen.updated", {
      orderId: serialized.id,
      status: serialized.status,
    })
    publishRealtimeEvent(cart.tenantId, "payment.updated", {
      orderId: serialized.id,
      status: "PENDING",
    })
    publishRealtimeEvent(cart.tenantId, "stock.updated", {
      orderId: serialized.id,
    })
    publishRealtimeEvent(cart.tenantId, "customer.updated", {
      customerId: serialized.customerId,
    })
    publishRealtimeEvent(cart.tenantId, "menu.updated", {
      orderId: serialized.id,
    })

    await createNotification({
      tenantId: cart.tenantId,
      type: "ORDER_NEW",
      title: `Novo pedido E-Cardápio ${serialized.code}`,
      body: `${serialized.customerName} confirmou pedido via E-Cardápio.`,
      link: "/orders",
    })

    for (const lp of lowStockProducts) {
      await createNotification({
        tenantId: cart.tenantId,
        type: "STOCK_LOW",
        title: `Estoque baixo: ${lp.name}`,
        body: `Restam ${lp.stockQty} unidades (mínimo: ${lp.minStockQty}).`,
        link: "/products",
      })
    }
  }

  return { order: serialized, deduplicated }
}
