import {
  FulfillmentType,
  OrderOrigin,
  OrderPaymentStatus,
  OrderStatus,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  StockMovementType,
} from "@prisma/client"
import { prisma, centsToDecimal, decimalToCents, type PrismaTx } from "../prisma"
import { ConflictError, NotFoundError, ValidationError } from "../errors"
import { generateReferenceCode } from "../security/crypto"
import { sanitizeText, normalizePhone } from "../utils/format"
import type { ActorContext } from "../auth/session"
import { upsertCustomerByPhone } from "./customers.service"
import { createNotification, recordAuditLog } from "./audit.service"
import {
  deductOrderIngredientsInTx,
  formatIngredientQty,
  getRecipesByProductIds,
  returnOrderIngredientsInTx,
  type DeductedIngredientInfo,
} from "./ingredients.service"
import { publishRealtimeEvent } from "../realtime/event-bus"

// =============================================================================
// ORDER STATUS STATE MACHINE (Strict Valid Transitions)
// =============================================================================

export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: [
    OrderStatus.AWAITING_CONFIRMATION,
    OrderStatus.CONFIRMED,
    OrderStatus.PREPARING,
    OrderStatus.CANCELLED,
  ],
  AWAITING_CONFIRMATION: [OrderStatus.CONFIRMED, OrderStatus.CANCELLED],
  CONFIRMED: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
  PREPARING: [OrderStatus.READY, OrderStatus.CANCELLED],
  READY: [
    OrderStatus.OUT_FOR_DELIVERY,
    OrderStatus.COMPLETED,
    OrderStatus.CANCELLED,
  ],
  OUT_FOR_DELIVERY: [OrderStatus.COMPLETED, OrderStatus.CANCELLED],
  COMPLETED: [], // Requires explicit authorized reopen
  CANCELLED: [], // Requires explicit authorized reopen
}

export function isValidOrderTransition(
  from: OrderStatus,
  to: OrderStatus,
  allowReopen = false
): boolean {
  if (from === to) return false
  if (
    allowReopen &&
    (from === OrderStatus.CANCELLED || from === OrderStatus.COMPLETED) &&
    (to === OrderStatus.CONFIRMED || to === OrderStatus.PREPARING)
  ) {
    return true
  }
  return ALLOWED_ORDER_TRANSITIONS[from]?.includes(to) ?? false
}

export interface CreateOrderItemInput {
  productId: string
  variantId?: string | null
  quantity: number
  modifierIds?: Array<{ modifierId: string; quantity?: number }>
  observations?: string | null
}

export interface CreateOrderInput {
  storeId?: string | null
  customerId?: string | null
  customerName: string
  customerPhone?: string | null
  customerEmail?: string | null
  conversationId?: string | null
  cartId?: string | null
  origin?: OrderOrigin
  fulfillmentType?: FulfillmentType
  deliveryAddress?: Record<string, unknown> | null
  paymentMethod?: PaymentMethod
  deliveryFeeCents?: number
  discountCents?: number
  notes?: string | null
  priority?: number
  idempotencyKey?: string | null
  initialStatus?: OrderStatus
  items: CreateOrderItemInput[]
}

export function serializeOrder(order: {
  id: string
  tenantId: string
  storeId: string | null
  orderNumber: number
  code: string
  customerId: string | null
  customerNameSnapshot: string
  customerPhoneSnapshot: string | null
  conversationId: string | null
  cartId: string | null
  assignedUserId: string | null
  origin: OrderOrigin
  fulfillmentType: FulfillmentType
  deliveryAddressJson: Prisma.JsonValue
  status: OrderStatus
  paymentMethod: PaymentMethod
  paymentStatus: OrderPaymentStatus
  subtotal: Prisma.Decimal
  deliveryFee: Prisma.Decimal
  discount: Prisma.Decimal
  total: Prisma.Decimal
  notes: string | null
  cancelReason: string | null
  priority: number
  confirmedAt: Date | null
  kitchenStartedAt: Date | null
  ingredientsDeductedAt?: Date | null
  readyAt: Date | null
  completedAt: Date | null
  cancelledAt: Date | null
  createdAt: Date
  updatedAt: Date
  assignedUser?: { id: string; name: string } | null
  items?: Array<{
    id: string
    productId: string | null
    variantId: string | null
    productNameSnapshot: string
    variantNameSnapshot: string | null
    quantity: number
    unitPrice: Prisma.Decimal
    modifiersTotal: Prisma.Decimal
    totalPrice: Prisma.Decimal
    modifiersJson: Prisma.JsonValue
    observations: string | null
  }>
  statusHistory?: Array<{
    id: string
    fromStatus: OrderStatus | null
    toStatus: OrderStatus
    changedByName: string | null
    reason: string | null
    createdAt: Date
  }>
  payments?: Array<{
    id: string
    method: PaymentMethod
    provider?: string
    status: string
    amount: Prisma.Decimal
    receiptCode: string
    confirmedVia?: string | null
    paidAt: Date | null
    createdAt?: Date
  }>
}) {
  return {
    id: order.id,
    tenantId: order.tenantId,
    storeId: order.storeId,
    orderNumber: order.orderNumber,
    code: order.code,
    customerId: order.customerId,
    customerName: order.customerNameSnapshot,
    customerPhone: order.customerPhoneSnapshot,
    conversationId: order.conversationId,
    cartId: order.cartId,
    assignedUser: order.assignedUser ?? null,
    origin: order.origin,
    fulfillmentType: order.fulfillmentType,
    deliveryAddress: order.deliveryAddressJson,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    subtotalCents: decimalToCents(order.subtotal),
    deliveryFeeCents: decimalToCents(order.deliveryFee),
    discountCents: decimalToCents(order.discount),
    totalCents: decimalToCents(order.total),
    notes: order.notes,
    cancelReason: order.cancelReason,
    priority: order.priority,
    confirmedAt: order.confirmedAt?.toISOString() ?? null,
    kitchenStartedAt: order.kitchenStartedAt?.toISOString() ?? null,
    ingredientsDeductedAt: order.ingredientsDeductedAt?.toISOString() ?? null,
    readyAt: order.readyAt?.toISOString() ?? null,
    completedAt: order.completedAt?.toISOString() ?? null,
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    items: (order.items ?? []).map((i) => ({
      id: i.id,
      productId: i.productId,
      variantId: i.variantId,
      productName: i.productNameSnapshot,
      variantName: i.variantNameSnapshot,
      quantity: i.quantity,
      unitPriceCents: decimalToCents(i.unitPrice),
      modifiersTotalCents: decimalToCents(i.modifiersTotal),
      totalCents: decimalToCents(i.totalPrice),
      modifiers: Array.isArray(i.modifiersJson) ? i.modifiersJson : [],
      observations: i.observations,
    })),
    statusHistory: (order.statusHistory ?? []).map((h) => ({
      id: h.id,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      changedByName: h.changedByName,
      reason: h.reason,
      createdAt: h.createdAt.toISOString(),
    })),
    payments: (order.payments ?? []).map((p) => ({
      id: p.id,
      method: p.method,
      provider: p.provider ?? "MANUAL",
      status: p.status,
      amountCents: decimalToCents(p.amount),
      receiptCode: p.receiptCode,
      confirmedVia: p.confirmedVia ?? null,
      paidAt: p.paidAt?.toISOString() ?? null,
      createdAt: p.createdAt?.toISOString() ?? null,
    })),
  }
}

export async function listOrders(
  tenantId: string,
  params: {
    search?: string
    status?: OrderStatus | "ALL"
    origin?: OrderOrigin | "ALL"
    page?: number
    pageSize?: number
  } = {}
) {
  const page = Math.max(1, params.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25))
  const search = params.search?.trim()

  const where: Prisma.OrderWhereInput = {
    tenantId,
    deletedAt: null,
    ...(params.status && params.status !== "ALL" ? { status: params.status } : {}),
    ...(params.origin && params.origin !== "ALL" ? { origin: params.origin } : {}),
    ...(search
      ? {
          OR: [
            { code: { contains: search, mode: "insensitive" } },
            { customerNameSnapshot: { contains: search, mode: "insensitive" } },
            { customerPhoneSnapshot: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  }

  const [total, orders, groupedCounts] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        assignedUser: { select: { id: true, name: true } },
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
        payments: { orderBy: { createdAt: "desc" } },
      },
    }),
    prisma.order.groupBy({
      by: ["status"],
      where: { tenantId, deletedAt: null },
      _count: { _all: true },
    }),
  ])

  const countsByStatus: Record<string, number> = {}
  for (const g of groupedCounts) {
    countsByStatus[g.status] = g._count._all
  }

  return {
    items: orders.map(serializeOrder),
    countsByStatus,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  }
}

export async function getOrderById(tenantId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, tenantId, deletedAt: null },
    include: {
      assignedUser: { select: { id: true, name: true } },
      items: true,
      statusHistory: { orderBy: { createdAt: "asc" } },
      payments: { orderBy: { createdAt: "desc" } },
    },
  })
  if (!order) throw new NotFoundError("Pedido não encontrado.")
  return serializeOrder(order)
}

export async function createOrderInTransaction(
  tx: PrismaTx,
  params: {
    tenantId: string
    actorUserId?: string | null
    actorName?: string | null
    input: CreateOrderInput
  }
) {
  const { tenantId, input } = params

  if (input.idempotencyKey) {
    const existing = await tx.order.findUnique({
      where: {
        tenantId_idempotencyKey: { tenantId, idempotencyKey: input.idempotencyKey },
      },
      include: {
        assignedUser: { select: { id: true, name: true } },
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
        payments: true,
      },
    })
    if (existing) {
      return { order: existing, deduplicated: true, lowStockProducts: [] as Array<{ id: string; name: string; stockQty: number; minStockQty: number }> }
    }
  }

  if (!input.items || input.items.length === 0) {
    throw new ValidationError("O pedido precisa conter ao menos um item.")
  }

  // Resolve store
  const store = input.storeId
    ? await tx.store.findFirst({ where: { id: input.storeId, tenantId } })
    : await tx.store.findFirst({ where: { tenantId }, orderBy: { createdAt: "asc" } })

  // Resolve / upsert customer without duplication
  let customerId = input.customerId ?? null
  let customerName = sanitizeText(input.customerName, 120)
  let customerPhone = input.customerPhone?.trim() || null

  if (customerId) {
    const cust = await tx.customer.findFirst({
      where: { id: customerId, tenantId, deletedAt: null },
    })
    if (!cust) throw new ValidationError("Cliente inválido para esta empresa.")
    if (cust.isBlocked) {
      throw new ValidationError("Este cliente está bloqueado para novos pedidos.")
    }
    customerName = cust.name
    customerPhone = cust.phone
  } else if (customerPhone) {
    const cust = await upsertCustomerByPhone(
      tenantId,
      {
        name: customerName || "Cliente",
        phone: customerPhone,
        email: input.customerEmail,
      },
      tx
    )
    if (cust.isBlocked) {
      throw new ValidationError("Este cliente está bloqueado para novos pedidos.")
    }
    customerId = cust.id
    customerName = cust.name
    customerPhone = cust.phone
  }

  // Persist delivery address into CustomerAddress (deduplicated) so /customers always reflects it
  if (
    customerId &&
    input.deliveryAddress &&
    typeof input.deliveryAddress.street === "string" &&
    input.deliveryAddress.street.trim().length >= 2
  ) {
    const street = sanitizeText(String(input.deliveryAddress.street), 200)
    const number = sanitizeText(String(input.deliveryAddress.number || "S/N"), 30)
    const complement = input.deliveryAddress.complement
      ? sanitizeText(String(input.deliveryAddress.complement), 120)
      : null
    const neighborhood = sanitizeText(
      String(input.deliveryAddress.neighborhood || "Centro"),
      120
    )
    const storeAddr =
      store?.addressJson && typeof store.addressJson === "object"
        ? (store.addressJson as Record<string, string>)
        : {}
    const city = sanitizeText(
      String(input.deliveryAddress.city || storeAddr.city || ""),
      120
    )
    const state = sanitizeText(
      String(input.deliveryAddress.state || storeAddr.state || ""),
      4
    ).toUpperCase()

    const existingAddrs = await tx.customerAddress.findMany({
      where: { tenantId, customerId },
    })
    const alreadyExists = existingAddrs.some(
      (a) =>
        a.street.trim().toLowerCase() === street.trim().toLowerCase() &&
        a.number.trim().toLowerCase() === number.trim().toLowerCase()
    )
    if (!alreadyExists) {
      await tx.customerAddress.create({
        data: {
          tenantId,
          customerId,
          label: existingAddrs.length === 0 ? "Principal" : "Entrega",
          street,
          number,
          complement,
          neighborhood,
          city,
          state,
          zipCode: input.deliveryAddress.zipCode
            ? sanitizeText(String(input.deliveryAddress.zipCode), 20)
            : null,
          isDefault: existingAddrs.length === 0,
        },
      })
    }
  }

  // Link any existing WhatsApp conversation matching this customer's phone
  if (customerId && customerPhone) {
    const normPhone = normalizePhone(customerPhone)
    if (normPhone) {
      await tx.whatsAppConversation.updateMany({
        where: { tenantId, phone: normPhone, customerId: null },
        data: { customerId },
      })
    }
  }

  // Revalidate products, variants, modifiers & deduct stock atomically!
  let subtotalCents = 0
  const lowStockProducts: Array<{ id: string; name: string; stockQty: number; minStockQty: number }> = []
  const preparedItems: Array<{
    productId: string
    variantId: string | null
    productNameSnapshot: string
    variantNameSnapshot: string | null
    quantity: number
    unitPriceCents: number
    modifiersTotalCents: number
    totalCents: number
    modifiersJson: Array<{ id: string; name: string; priceCents: number; quantity: number }>
    observations: string | null
  }> = []

  for (const item of input.items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0 || item.quantity > 99) {
      throw new ValidationError("Quantidade de item inválida (permitido: 1 a 99).")
    }

    const product = await tx.product.findFirst({
      where: { id: item.productId, tenantId, deletedAt: null, active: true },
      include: {
        variants: { where: { active: true } },
      },
    })
    if (!product) {
      throw new ValidationError(`Produto não encontrado ou inativo (${item.productId}).`)
    }
    if (!product.available) {
      throw new ValidationError(`O produto "${product.name}" está indisponível no momento.`)
    }

    // Atomic conditional stock decrement prevents overselling under concurrency!
    if (product.trackStock) {
      const stockUpdate = await tx.product.updateMany({
        where: {
          id: product.id,
          tenantId,
          stockQty: { gte: item.quantity },
        },
        data: {
          stockQty: { decrement: item.quantity },
        },
      })
      if (stockUpdate.count === 0) {
        throw new ConflictError(
          `Estoque insuficiente para "${product.name}". Disponível: ${product.stockQty}.`
        )
      }
      const afterStock = await tx.product.findUnique({
        where: { id: product.id },
        select: { stockQty: true, minStockQty: true },
      })
      const nextStockQty = afterStock?.stockQty ?? Math.max(0, product.stockQty - item.quantity)
      const prevStockQty = nextStockQty + item.quantity
      if (nextStockQty <= 0) {
        await tx.product.update({
          where: { id: product.id },
          data: { available: false },
        })
      }
      if (nextStockQty <= product.minStockQty) {
        lowStockProducts.push({
          id: product.id,
          name: product.name,
          stockQty: nextStockQty,
          minStockQty: product.minStockQty,
        })
      }
      await tx.stockMovement.create({
        data: {
          tenantId,
          productId: product.id,
          type: StockMovementType.ORDER_RESERVE,
          quantityDelta: -item.quantity,
          previousQty: prevStockQty,
          newQty: nextStockQty,
          reason: `Baixa automática por pedido`,
          actorUserId: params.actorUserId ?? null,
        },
      })
    }

    const basePriceCents = product.promoPrice
      ? decimalToCents(product.promoPrice)
      : decimalToCents(product.price)

    let variantPriceDelta = 0
    let variantName: string | null = null
    if (item.variantId) {
      const variant = product.variants.find((v) => v.id === item.variantId)
      if (!variant) {
        throw new ValidationError(`Variante inválida para "${product.name}".`)
      }
      variantPriceDelta = decimalToCents(variant.priceDelta)
      variantName = variant.name
    }

    const modifierSnapshots: Array<{
      id: string
      name: string
      priceCents: number
      quantity: number
    }> = []
    let modifiersTotalCents = 0

    if (item.modifierIds && item.modifierIds.length > 0) {
      const modIds = item.modifierIds.map((m) => m.modifierId)
      const mods = await tx.modifier.findMany({
        where: { id: { in: modIds }, tenantId, active: true },
      })
      const modMap = new Map(mods.map((m) => [m.id, m]))
      for (const sel of item.modifierIds) {
        const mod = modMap.get(sel.modifierId)
        if (!mod) {
          throw new ValidationError("Adicional selecionado inválido ou inativo.")
        }
        const mQty = Math.max(1, Math.min(mod.maxQuantity, sel.quantity ?? 1))
        const mPrice = decimalToCents(mod.priceDelta)
        modifiersTotalCents += mPrice * mQty
        modifierSnapshots.push({
          id: mod.id,
          name: mod.name,
          priceCents: mPrice,
          quantity: mQty,
        })
      }
    }

    const unitPriceCents = basePriceCents + variantPriceDelta
    const itemTotalCents = (unitPriceCents + modifiersTotalCents) * item.quantity
    subtotalCents += itemTotalCents

    preparedItems.push({
      productId: product.id,
      variantId: item.variantId ?? null,
      productNameSnapshot: product.name,
      variantNameSnapshot: variantName,
      quantity: item.quantity,
      unitPriceCents,
      modifiersTotalCents,
      totalCents: itemTotalCents,
      modifiersJson: modifierSnapshots,
      observations: item.observations ? sanitizeText(item.observations, 400) : null,
    })
  }

  const fulfillmentType = input.fulfillmentType ?? FulfillmentType.DELIVERY
  const defaultDeliveryFee =
    fulfillmentType === FulfillmentType.DELIVERY && store
      ? decimalToCents(store.deliveryFee)
      : 0
  const deliveryFeeCents = Math.max(
    0,
    input.deliveryFeeCents !== undefined ? input.deliveryFeeCents : defaultDeliveryFee
  )
  const discountCents = Math.max(0, Math.min(subtotalCents, input.discountCents ?? 0))
  const totalCents = Math.max(0, subtotalCents + deliveryFeeCents - discountCents)

  // Serialize per-tenant sequential order numbers using transaction-scoped advisory lock
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`
  const lastOrder = await tx.order.findFirst({
    where: { tenantId },
    orderBy: { orderNumber: "desc" },
    select: { orderNumber: true },
  })
  const nextNumber = (lastOrder?.orderNumber ?? 1000) + 1
  const code = `#PF-${nextNumber}`
  const initialStatus = input.initialStatus ?? OrderStatus.NEW

  const created = await tx.order.create({
    data: {
      tenantId,
      storeId: store?.id ?? null,
      orderNumber: nextNumber,
      code,
      customerId,
      customerNameSnapshot: customerName || "Cliente Balcão",
      customerPhoneSnapshot: customerPhone,
      conversationId: input.conversationId ?? null,
      cartId: input.cartId ?? null,
      assignedUserId: params.actorUserId ?? null,
      origin: input.origin ?? OrderOrigin.POS,
      fulfillmentType,
      deliveryAddressJson: (input.deliveryAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      status: initialStatus,
      paymentMethod: input.paymentMethod ?? PaymentMethod.PIX,
      paymentStatus: OrderPaymentStatus.PENDING,
      subtotal: centsToDecimal(subtotalCents),
      deliveryFee: centsToDecimal(deliveryFeeCents),
      discount: centsToDecimal(discountCents),
      total: centsToDecimal(totalCents),
      notes: input.notes ? sanitizeText(input.notes, 1000) : null,
      priority: input.priority ?? 0,
      idempotencyKey: input.idempotencyKey || null,
      confirmedAt: initialStatus === OrderStatus.CONFIRMED ? new Date() : null,
      items: {
        create: preparedItems.map((i) => ({
          tenantId,
          productId: i.productId,
          variantId: i.variantId,
          productNameSnapshot: i.productNameSnapshot,
          variantNameSnapshot: i.variantNameSnapshot,
          quantity: i.quantity,
          unitPrice: centsToDecimal(i.unitPriceCents),
          modifiersTotal: centsToDecimal(i.modifiersTotalCents),
          totalPrice: centsToDecimal(i.totalCents),
          modifiersJson: i.modifiersJson,
          observations: i.observations,
        })),
      },
      statusHistory: {
        create: {
          tenantId,
          fromStatus: null,
          toStatus: initialStatus,
          changedByUserId: params.actorUserId ?? null,
          changedByName: params.actorName ?? "Sistema",
          reason: `Pedido criado via ${input.origin ?? OrderOrigin.POS}`,
        },
      },
    },
    include: {
      assignedUser: { select: { id: true, name: true } },
      items: true,
      statusHistory: { orderBy: { createdAt: "asc" } },
      payments: true,
    },
  })

  // Auto-create linked PENDING payment so /orders and /payments stay 100% in sync from creation
  if (totalCents > 0) {
    const payMethod = input.paymentMethod ?? PaymentMethod.PIX
    const feeRate =
      payMethod === PaymentMethod.CREDIT_CARD
        ? 0.0399
        : payMethod === PaymentMethod.DEBIT_CARD
          ? 0.0199
          : payMethod === PaymentMethod.PIX
            ? 0.0099
            : 0
    const feeCents = Math.round(totalCents * feeRate)
    const initialPay = await tx.payment.create({
      data: {
        tenantId,
        orderId: created.id,
        customerId,
        provider: PaymentProvider.MANUAL,
        idempotencyKey: `order_initial_${created.id}`,
        method: payMethod,
        status: PaymentStatus.PENDING,
        amount: centsToDecimal(totalCents),
        feeAmount: centsToDecimal(feeCents),
        netAmount: centsToDecimal(Math.max(0, totalCents - feeCents)),
        receiptCode: generateReferenceCode("PAY"),
        rawMetadataJson: { source: "AUTO_ON_ORDER_CREATE" },
      },
    })
    created.payments = [initialPay]
  }

  return { order: created, deduplicated: false, lowStockProducts }
}

export async function createOrder(
  actor: ActorContext,
  input: CreateOrderInput
) {
  const { order, deduplicated, lowStockProducts } = await prisma.$transaction((tx) =>
    createOrderInTransaction(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorName: actor.name,
      input,
    })
  )

  const serialized = serializeOrder(order)

  if (!deduplicated) {
    publishRealtimeEvent(actor.tenantId, "order.created", { order: serialized })
    publishRealtimeEvent(actor.tenantId, "kitchen.updated", {
      orderId: serialized.id,
      status: serialized.status,
    })
    publishRealtimeEvent(actor.tenantId, "payment.updated", {
      orderId: serialized.id,
      status: "PENDING",
    })
    publishRealtimeEvent(actor.tenantId, "stock.updated", {
      orderId: serialized.id,
    })
    publishRealtimeEvent(actor.tenantId, "customer.updated", {
      customerId: serialized.customerId,
    })

    await createNotification({
      tenantId: actor.tenantId,
      type: "ORDER_NEW",
      title: `Novo pedido ${serialized.code}`,
      body: `${serialized.customerName} — R$ ${(serialized.totalCents / 100).toFixed(2).replace(".", ",")}`,
      link: "/orders",
    })

    for (const lp of lowStockProducts) {
      await createNotification({
        tenantId: actor.tenantId,
        type: "STOCK_LOW",
        title: `Estoque baixo: ${lp.name}`,
        body: `Restam apenas ${lp.stockQty} unidades (mínimo: ${lp.minStockQty}).`,
        link: "/products",
      })
    }

    await recordAuditLog({
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: "ORDER_CREATED",
      entityType: "ORDER",
      entityId: order.id,
      ipAddress: actor.ipAddress,
      metadata: { code: order.code, totalCents: serialized.totalCents },
    })
  }

  return { order: serialized, deduplicated }
}

export async function transitionOrderStatus(
  actor: ActorContext,
  orderId: string,
  input: {
    toStatus: OrderStatus
    reason?: string | null
    reopen?: boolean
  }
) {
  const {
    nextOrder: updated,
    deductedIngredients,
    lowIngredientAlerts,
    ingredientsReturned,
    cancelledPendingPayments,
  } = await prisma.$transaction(async (tx) => {
    const existing = await tx.order.findFirst({
      where: { id: orderId, tenantId: actor.tenantId, deletedAt: null },
      include: { items: true },
    })
    if (!existing) throw new NotFoundError("Pedido não encontrado.")

    const canReopen =
      Boolean(input.reopen) &&
      (actor.isSuperAdmin || actor.permissions.has("orders:reopen"))

    if (!isValidOrderTransition(existing.status, input.toStatus, canReopen)) {
      throw new ValidationError(
        `Transição inválida de "${existing.status}" para "${input.toStatus}".`
      )
    }

    let deductedIngredients: DeductedIngredientInfo[] = []
    let lowIngredientAlerts: DeductedIngredientInfo[] = []
    let ingredientsReturned = 0
    let cancelledPendingPayments = false

    // Restore stock & cancel pending payments atomically if cancelling a non-cancelled order
    if (
      input.toStatus === OrderStatus.CANCELLED &&
      existing.status !== OrderStatus.CANCELLED
    ) {
      for (const item of existing.items) {
        if (!item.productId) continue
        const prod = await tx.product.findFirst({
          where: { id: item.productId, tenantId: actor.tenantId },
        })
        if (prod && prod.trackStock) {
          const updatedProd = await tx.product.update({
            where: { id: prod.id },
            data: { stockQty: { increment: item.quantity }, available: true },
            select: { stockQty: true },
          })
          await tx.stockMovement.create({
            data: {
              tenantId: actor.tenantId,
              productId: prod.id,
              type: StockMovementType.ORDER_CANCEL_RETURN,
              quantityDelta: item.quantity,
              previousQty: updatedProd.stockQty - item.quantity,
              newQty: updatedProd.stockQty,
              reason: `Estorno de estoque — cancelamento do pedido ${existing.code}`,
              referenceType: "ORDER",
              referenceId: existing.id,
              actorUserId: actor.userId,
            },
          })
        }
      }

      // If cancelled while still in PREPARING (before READY), return kitchen ingredients
      if (
        existing.status === OrderStatus.PREPARING &&
        existing.ingredientsDeductedAt
      ) {
        ingredientsReturned = await returnOrderIngredientsInTx(tx, {
          tenantId: actor.tenantId,
          orderId: existing.id,
          orderCode: existing.code,
          actorUserId: actor.userId,
        })
      }

      // Cancel unpaid pending payment rows so /payments "A receber" stays synced
      const cancelledPays = await tx.payment.updateMany({
        where: {
          tenantId: actor.tenantId,
          orderId: existing.id,
          status: { in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING] },
        },
        data: { status: PaymentStatus.CANCELLED },
      })
      if (cancelledPays.count > 0) cancelledPendingPayments = true
    }

    // Re-reserve stock atomically if reopening a CANCELLED order (prevents stock inflation!)
    if (
      existing.status === OrderStatus.CANCELLED &&
      input.toStatus !== OrderStatus.CANCELLED
    ) {
      for (const item of existing.items) {
        if (!item.productId) continue
        const prod = await tx.product.findFirst({
          where: { id: item.productId, tenantId: actor.tenantId },
        })
        if (prod && prod.trackStock) {
          const reserved = await tx.product.updateMany({
            where: {
              id: prod.id,
              tenantId: actor.tenantId,
              stockQty: { gte: item.quantity },
            },
            data: { stockQty: { decrement: item.quantity } },
          })
          if (reserved.count === 0) {
            throw new ConflictError(
              `Estoque insuficiente para reabrir "${prod.name}" (disponível: ${prod.stockQty}).`
            )
          }
          const after = await tx.product.findUnique({
            where: { id: prod.id },
            select: { stockQty: true },
          })
          const nextQty = after?.stockQty ?? 0
          if (nextQty <= 0) {
            await tx.product.update({
              where: { id: prod.id },
              data: { available: false },
            })
          }
          await tx.stockMovement.create({
            data: {
              tenantId: actor.tenantId,
              productId: prod.id,
              type: StockMovementType.ORDER_RESERVE,
              quantityDelta: -item.quantity,
              previousQty: nextQty + item.quantity,
              newQty: nextQty,
              reason: `Re-reserva de estoque — reabertura do pedido ${existing.code}`,
              referenceType: "ORDER",
              referenceId: existing.id,
              actorUserId: actor.userId,
            },
          })
        }
      }
    }

    // Automatic Kitchen Ingredient Deduction (Ficha Técnica / Recipe BOM)
    // Fires atomically the moment an order enters kitchen preparation (`PREPARING`),
    // or if an order skips directly to `READY`/`COMPLETED` without deducting yet.
    const shouldDeductIngredients =
      (
        [
          OrderStatus.PREPARING,
          OrderStatus.READY,
          OrderStatus.OUT_FOR_DELIVERY,
          OrderStatus.COMPLETED,
        ] as OrderStatus[]
      ).includes(input.toStatus) && !existing.ingredientsDeductedAt

    const now = new Date()
    const timestamps: Prisma.OrderUpdateInput = {}
    if (shouldDeductIngredients) {
      const ingRes = await deductOrderIngredientsInTx(tx, {
        tenantId: actor.tenantId,
        orderId: existing.id,
        orderCode: existing.code,
        actorUserId: actor.userId,
        items: existing.items,
      })
      deductedIngredients = ingRes.deducted
      lowIngredientAlerts = ingRes.lowStockAlerts
      timestamps.ingredientsDeductedAt = now
    }

    if (input.toStatus === OrderStatus.CONFIRMED && !existing.confirmedAt) {
      timestamps.confirmedAt = now
    }
    if (input.toStatus === OrderStatus.PREPARING && !existing.kitchenStartedAt) {
      timestamps.kitchenStartedAt = now
    }
    if (input.toStatus === OrderStatus.READY) {
      timestamps.readyAt = now
    }
    if (input.toStatus === OrderStatus.COMPLETED) {
      timestamps.completedAt = now
    }
    if (input.toStatus === OrderStatus.CANCELLED) {
      timestamps.cancelledAt = now
      timestamps.cancelReason = input.reason
        ? sanitizeText(input.reason, 400)
        : "Cancelado pelo operador"
      if (ingredientsReturned > 0) {
        timestamps.ingredientsDeductedAt = null
      }
      if (existing.paymentStatus === OrderPaymentStatus.PENDING) {
        timestamps.paymentStatus = OrderPaymentStatus.CANCELLED
      }
    }

    const nextOrder = await tx.order.update({
      where: { id: existing.id },
      data: {
        status: input.toStatus,
        ...timestamps,
        statusHistory: {
          create: {
            tenantId: actor.tenantId,
            fromStatus: existing.status,
            toStatus: input.toStatus,
            changedByUserId: actor.userId,
            changedByName: actor.name,
            reason: input.reason ? sanitizeText(input.reason, 400) : null,
          },
        },
      },
      include: {
        assignedUser: { select: { id: true, name: true } },
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
        payments: { orderBy: { createdAt: "desc" } },
      },
    })

    return {
      nextOrder,
      deductedIngredients,
      lowIngredientAlerts,
      ingredientsReturned,
      cancelledPendingPayments,
    }
  })

  const serialized = serializeOrder(updated)
  publishRealtimeEvent(actor.tenantId, "order.status_changed", {
    order: serialized,
  })
  publishRealtimeEvent(actor.tenantId, "kitchen.updated", {
    orderId: serialized.id,
    status: serialized.status,
  })
  if (
    deductedIngredients.length > 0 ||
    ingredientsReturned > 0 ||
    input.toStatus === OrderStatus.CANCELLED
  ) {
    publishRealtimeEvent(actor.tenantId, "stock.updated", {
      orderId: serialized.id,
      orderCode: serialized.code,
      deductedCount: deductedIngredients.length,
    })
  }
  if (cancelledPendingPayments || input.toStatus === OrderStatus.COMPLETED) {
    publishRealtimeEvent(actor.tenantId, "payment.updated", {
      orderId: serialized.id,
    })
  }
  publishRealtimeEvent(actor.tenantId, "customer.updated", {
    customerId: serialized.customerId,
  })

  for (const alert of lowIngredientAlerts) {
    await createNotification({
      tenantId: actor.tenantId,
      type: "STOCK_LOW",
      title: `Insumo em estoque baixo: ${alert.name}`,
      body: `Após o preparo do pedido ${serialized.code}, restam ${formatIngredientQty(alert.newQty, alert.unit)} (mínimo: ${formatIngredientQty(alert.minStockQty, alert.unit)}).`,
      link: "/products",
    })
    publishRealtimeEvent(actor.tenantId, "stock.low", {
      ingredientId: alert.ingredientId,
      name: alert.name,
      stockQty: alert.newQty,
      minStockQty: alert.minStockQty,
    })
  }

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "ORDER_STATUS_CHANGED",
    entityType: "ORDER",
    entityId: updated.id,
    ipAddress: actor.ipAddress,
    metadata: {
      toStatus: input.toStatus,
      reason: input.reason,
      deductedIngredients: deductedIngredients.map((d) => ({
        name: d.name,
        consumed: d.consumedQty,
        unit: d.unit,
      })),
    },
  })

  return {
    ...serialized,
    deductedIngredients,
  }
}

export async function updateOrderDetails(
  actor: ActorContext,
  orderId: string,
  input: {
    notes?: string | null
    priority?: number
    deliveryAddress?: Record<string, unknown> | null
    paymentMethod?: PaymentMethod
    deliveryFeeCents?: number
    discountCents?: number
    assignedUserId?: string | null
  }
) {
  const existing = await prisma.order.findFirst({
    where: { id: orderId, tenantId: actor.tenantId, deletedAt: null },
  })
  if (!existing) throw new NotFoundError("Pedido não encontrado.")

  if (existing.status === OrderStatus.COMPLETED || existing.status === OrderStatus.CANCELLED) {
    throw new ValidationError("Não é possível editar um pedido concluído ou cancelado.")
  }

  if (
    existing.paymentStatus === OrderPaymentStatus.PAID &&
    (input.deliveryFeeCents !== undefined || input.discountCents !== undefined)
  ) {
    throw new ValidationError(
      "Não é possível alterar taxa de entrega ou desconto de um pedido já pago."
    )
  }

  if (input.assignedUserId) {
    const member = await prisma.tenantMember.findFirst({
      where: {
        tenantId: actor.tenantId,
        userId: input.assignedUserId,
        active: true,
      },
      select: { id: true },
    })
    if (!member) {
      throw new NotFoundError("Responsável selecionado não pertence a esta equipe.")
    }
  }

  const subtotalCents = decimalToCents(existing.subtotal)
  const deliveryFeeCents =
    input.deliveryFeeCents !== undefined
      ? Math.max(0, input.deliveryFeeCents)
      : decimalToCents(existing.deliveryFee)
  const discountCents =
    input.discountCents !== undefined
      ? Math.max(0, Math.min(subtotalCents, input.discountCents))
      : decimalToCents(existing.discount)
  const totalCents = Math.max(0, subtotalCents + deliveryFeeCents - discountCents)

  const updated = await prisma.order.update({
    where: { id: existing.id },
    data: {
      ...(input.notes !== undefined
        ? { notes: input.notes ? sanitizeText(input.notes, 1000) : null }
        : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.deliveryAddress !== undefined
        ? {
            deliveryAddressJson: (input.deliveryAddress ??
              Prisma.JsonNull) as Prisma.InputJsonValue,
          }
        : {}),
      ...(input.paymentMethod !== undefined
        ? { paymentMethod: input.paymentMethod }
        : {}),
      ...(input.assignedUserId !== undefined
        ? { assignedUserId: input.assignedUserId }
        : {}),
      deliveryFee: centsToDecimal(deliveryFeeCents),
      discount: centsToDecimal(discountCents),
      total: centsToDecimal(totalCents),
    },
    include: {
      assignedUser: { select: { id: true, name: true } },
      items: true,
      statusHistory: { orderBy: { createdAt: "asc" } },
      payments: true,
    },
  })

  const serialized = serializeOrder(updated)
  publishRealtimeEvent(actor.tenantId, "order.updated", { order: serialized })
  return serialized
}

export async function deleteOrder(actor: ActorContext, orderId: string) {
  const existing = await prisma.order.findFirst({
    where: { id: orderId, tenantId: actor.tenantId, deletedAt: null },
    include: { items: true },
  })
  if (!existing) throw new NotFoundError("Pedido não encontrado.")
  if (existing.status !== OrderStatus.CANCELLED && existing.status !== OrderStatus.NEW) {
    throw new ValidationError(
      "Apenas pedidos novos ou cancelados podem ser removidos."
    )
  }

  await prisma.$transaction(async (tx) => {
    // Return reserved stock if deleting a NEW order
    if (existing.status === OrderStatus.NEW) {
      for (const item of existing.items) {
        if (!item.productId) continue
        const prod = await tx.product.findFirst({
          where: { id: item.productId, tenantId: actor.tenantId },
        })
        if (prod && prod.trackStock) {
          const updatedProd = await tx.product.update({
            where: { id: prod.id },
            data: { stockQty: { increment: item.quantity }, available: true },
            select: { stockQty: true },
          })
          await tx.stockMovement.create({
            data: {
              tenantId: actor.tenantId,
              productId: prod.id,
              type: StockMovementType.ORDER_CANCEL_RETURN,
              quantityDelta: item.quantity,
              previousQty: updatedProd.stockQty - item.quantity,
              newQty: updatedProd.stockQty,
              reason: `Estorno de estoque — remoção do pedido ${existing.code}`,
              referenceType: "ORDER",
              referenceId: existing.id,
              actorUserId: actor.userId,
            },
          })
        }
      }
    }

    await tx.order.update({
      where: { id: existing.id },
      data: { deletedAt: new Date() },
    })
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "ORDER_DELETED",
    entityType: "ORDER",
    entityId: existing.id,
    ipAddress: actor.ipAddress,
  })

  return { ok: true }
}

export async function getKitchenQueue(tenantId: string) {
  const activeStatuses: OrderStatus[] = [
    OrderStatus.NEW,
    OrderStatus.CONFIRMED,
    OrderStatus.PREPARING,
    OrderStatus.READY,
  ]

  const [activeOrders, recentCompleted] = await Promise.all([
    prisma.order.findMany({
      where: {
        tenantId,
        deletedAt: null,
        status: { in: activeStatuses },
      },
      orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
        payments: { orderBy: { createdAt: "desc" } },
      },
    }),
    prisma.order.findMany({
      where: {
        tenantId,
        deletedAt: null,
        status: { in: [OrderStatus.OUT_FOR_DELIVERY, OrderStatus.COMPLETED] },
        updatedAt: { gte: new Date(Date.now() - 12 * 3600 * 1000) },
      },
      orderBy: { updatedAt: "desc" },
      take: 25,
      include: {
        items: true,
        payments: { orderBy: { createdAt: "desc" } },
      },
    }),
  ])

  const allProductIds = activeOrders
    .flatMap((o) => o.items.map((i) => i.productId))
    .filter((id): id is string => Boolean(id))
  const recipesByProduct = await getRecipesByProductIds(tenantId, allProductIds)

  const enrichActive = activeOrders.map((order) => {
    const agg = new Map<
      string,
      { ingredientId: string; name: string; unitLabel: string; quantity: number; stockQty: number }
    >()
    for (const item of order.items) {
      if (!item.productId) continue
      const recs = recipesByProduct.get(item.productId) ?? []
      for (const r of recs) {
        const curr = agg.get(r.ingredientId) ?? {
          ingredientId: r.ingredientId,
          name: r.name,
          unitLabel: r.unitLabel,
          quantity: 0,
          stockQty: r.stockQty,
        }
        curr.quantity = Math.round((curr.quantity + r.quantity * item.quantity) * 1000) / 1000
        agg.set(r.ingredientId, curr)
      }
    }
    return {
      ...serializeOrder(order),
      recipeIngredients: Array.from(agg.values()),
    }
  })

  return {
    active: enrichActive,
    history: recentCompleted.map(serializeOrder),
  }
}
