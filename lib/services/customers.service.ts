import { CustomerSegment, Prisma } from "@prisma/client"
import { prisma, decimalToCents, type PrismaTx } from "../prisma"
import { decryptSecret, encryptSecret } from "../security/crypto"
import {
  formatPhoneDisplay,
  normalizePhone,
  sanitizeText,
} from "../utils/format"
import { ConflictError, NotFoundError, ValidationError } from "../errors"
import type { ActorContext } from "../auth/session"
import { recordAuditLog } from "./audit.service"
import { publishRealtimeEvent } from "../realtime/event-bus"

export interface ListCustomersParams {
  search?: string
  segment?: CustomerSegment | "ALL"
  blocked?: boolean
  page?: number
  pageSize?: number
}

export async function listCustomers(
  tenantId: string,
  params: ListCustomersParams = {}
) {
  const page = Math.max(1, params.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20))
  const search = params.search?.trim()

  const where: Prisma.CustomerWhereInput = {
    tenantId,
    deletedAt: null,
    ...(params.segment && params.segment !== "ALL"
      ? { segment: params.segment }
      : {}),
    ...(params.blocked !== undefined ? { isBlocked: params.blocked } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
            { phone: { contains: search, mode: "insensitive" } },
            { phoneNormalized: { contains: normalizePhone(search) || search } },
          ],
        }
      : {}),
  }

  const [total, customers] = await Promise.all([
    prisma.customer.count({ where }),
    prisma.customer.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        addresses: { orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] },
        orders: {
          where: { deletedAt: null },
          select: {
            id: true,
            total: true,
            status: true,
            paymentStatus: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        },
        _count: {
          select: { conversations: true },
        },
      },
    }),
  ])

  const items = customers.map((c) => {
    const validOrders = c.orders.filter((o) => o.status !== "CANCELLED")
    const unpaidOrders = validOrders.filter(
      (o) => o.paymentStatus !== "PAID" && o.paymentStatus !== "REFUNDED"
    )
    const pendingBalanceCents = unpaidOrders.reduce(
      (sum, o) => sum + decimalToCents(o.total),
      0
    )
    const totalSpentCents = validOrders.reduce(
      (sum, o) => sum + decimalToCents(o.total),
      0
    )
    const ordersCount = validOrders.length
    const avgTicketCents =
      ordersCount > 0 ? Math.round(totalSpentCents / ordersCount) : 0
    const lastOrderAt = c.orders[0]?.createdAt?.toISOString() ?? null

    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      segment: c.segment,
      tags: Array.isArray(c.tags) ? (c.tags as string[]) : [],
      notes: c.notes,
      preferences: c.preferencesJson,
      isBlocked: c.isBlocked,
      isRecurring: ordersCount >= 2,
      anonymizedAt: c.anonymizedAt?.toISOString() ?? null,
      ordersCount,
      unpaidOrdersCount: unpaidOrders.length,
      pendingBalanceCents,
      totalSpentCents,
      avgTicketCents,
      lastOrderAt,
      conversationsCount: c._count.conversations,
      addresses: c.addresses,
      createdAt: c.createdAt.toISOString(),
    }
  })

  return {
    items,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  }
}

export async function getCustomerDetail(tenantId: string, customerId: string) {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId, deletedAt: null },
    include: {
      addresses: { orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] },
      orders: {
        where: { deletedAt: null },
        orderBy: { createdAt: "desc" },
        take: 30,
        include: {
          items: true,
          payments: { orderBy: { createdAt: "desc" } },
        },
      },
      conversations: {
        orderBy: { lastMessageAt: "desc" },
        take: 10,
        include: {
          messages: {
            orderBy: { createdAt: "desc" },
            take: 3,
            select: {
              id: true,
              direction: true,
              content: true,
              createdAt: true,
            },
          },
        },
      },
    },
  })

  if (!customer) {
    throw new NotFoundError("Cliente não encontrado.")
  }

  // Auto-sync missing addresses from past orders (e.g., orders created before CustomerAddress sync)
  let addresses = customer.addresses
  const existingKeys = new Set(
    addresses.map(
      (a) => `${a.street.trim().toLowerCase()}|${a.number.trim().toLowerCase()}`
    )
  )
  const newAddressesToCreate: Array<{
    street: string
    number: string
    complement: string | null
    neighborhood: string
    city: string
    state: string
    zipCode: string | null
  }> = []

  for (const o of customer.orders) {
    if (!o.deliveryAddressJson || typeof o.deliveryAddressJson !== "object") continue
    const raw = o.deliveryAddressJson as Record<string, unknown>
    const street = typeof raw.street === "string" ? sanitizeText(raw.street, 200) : ""
    if (street.length < 2) continue
    const number =
      typeof raw.number === "string" && raw.number.trim()
        ? sanitizeText(raw.number, 30)
        : "S/N"
    const key = `${street.toLowerCase()}|${number.toLowerCase()}`
    if (existingKeys.has(key)) continue
    existingKeys.add(key)
    newAddressesToCreate.push({
      street,
      number,
      complement:
        typeof raw.complement === "string" && raw.complement.trim()
          ? sanitizeText(raw.complement, 120)
          : null,
      neighborhood:
        typeof raw.neighborhood === "string" && raw.neighborhood.trim()
          ? sanitizeText(raw.neighborhood, 120)
          : "",
      city: typeof raw.city === "string" ? sanitizeText(raw.city, 120) : "",
      state:
        typeof raw.state === "string"
          ? sanitizeText(raw.state, 4).toUpperCase()
          : "",
      zipCode:
        typeof raw.zipCode === "string" && raw.zipCode.trim()
          ? sanitizeText(raw.zipCode, 20)
          : null,
    })
  }

  if (newAddressesToCreate.length > 0) {
    const createdAddrs = await Promise.all(
      newAddressesToCreate.map((addr, idx) =>
        prisma.customerAddress.create({
          data: {
            tenantId,
            customerId: customer.id,
            label: addresses.length === 0 && idx === 0 ? "Principal" : "Entrega",
            ...addr,
            isDefault: addresses.length === 0 && idx === 0,
          },
        })
      )
    )
    addresses = [...addresses, ...createdAddrs]
  }

  // Also fetch WhatsApp conversations matching normalized phone even if not yet linked by customerId
  let conversations = customer.conversations
  if (customer.phoneNormalized && !customer.anonymizedAt) {
    const phoneConvs = await prisma.whatsAppConversation.findMany({
      where: {
        tenantId,
        OR: [{ customerId: customer.id }, { phone: customer.phoneNormalized }],
      },
      orderBy: { lastMessageAt: "desc" },
      take: 10,
      include: {
        messages: {
          orderBy: { createdAt: "desc" },
          take: 3,
          select: {
            id: true,
            direction: true,
            content: true,
            createdAt: true,
          },
        },
      },
    })
    conversations = phoneConvs
  }

  const validOrders = customer.orders.filter((o) => o.status !== "CANCELLED")
  const unpaidOrders = validOrders.filter(
    (o) => o.paymentStatus !== "PAID" && o.paymentStatus !== "REFUNDED"
  )
  const paidOrders = validOrders.filter((o) => o.paymentStatus === "PAID")
  const pendingBalanceCents = unpaidOrders.reduce(
    (sum, o) => sum + decimalToCents(o.total),
    0
  )
  const paidTotalCents = paidOrders.reduce(
    (sum, o) => sum + decimalToCents(o.total),
    0
  )
  const totalSpentCents = validOrders.reduce(
    (sum, o) => sum + decimalToCents(o.total),
    0
  )
  const ordersCount = validOrders.length
  const avgTicketCents =
    ordersCount > 0 ? Math.round(totalSpentCents / ordersCount) : 0

  let maskedCpf: string | null = null
  if (customer.cpfEncrypted) {
    try {
      const plain = decryptSecret(customer.cpfEncrypted).replace(/\D/g, "")
      if (plain.length === 11) {
        maskedCpf = `***.${plain.slice(3, 6)}.${plain.slice(6, 9)}-**`
      }
    } catch {
      maskedCpf = null
    }
  }

  const waDigits = customer.phoneNormalized.replace(/\D/g, "")

  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    phoneDisplay: customer.anonymizedAt
      ? customer.phone
      : formatPhoneDisplay(customer.phone),
    whatsappDirectUrl:
      !customer.anonymizedAt && waDigits.length >= 10
        ? `https://wa.me/${waDigits}`
        : null,
    email: customer.email,
    maskedCpf,
    notes: customer.notes,
    preferences: customer.preferencesJson,
    tags: Array.isArray(customer.tags) ? (customer.tags as string[]) : [],
    segment: customer.segment,
    isBlocked: customer.isBlocked,
    isRecurring: ordersCount >= 2,
    lgpdConsentAt: customer.lgpdConsentAt?.toISOString() ?? null,
    anonymizedAt: customer.anonymizedAt?.toISOString() ?? null,
    ordersCount,
    unpaidOrdersCount: unpaidOrders.length,
    pendingBalanceCents,
    paidTotalCents,
    totalSpentCents,
    avgTicketCents,
    lastOrderAt: customer.orders[0]?.createdAt?.toISOString() ?? null,
    addresses,
    orders: customer.orders.map((o) => ({
      id: o.id,
      code: o.code,
      status: o.status,
      origin: o.origin,
      fulfillmentType: o.fulfillmentType,
      paymentStatus: o.paymentStatus,
      paymentMethod: o.paymentMethod,
      totalCents: decimalToCents(o.total),
      discountCents: decimalToCents(o.discount),
      notes: o.notes,
      deliveryAddress:
        o.deliveryAddressJson && typeof o.deliveryAddressJson === "object"
          ? (o.deliveryAddressJson as Record<string, string>)
          : null,
      itemsCount: o.items.reduce((s, i) => s + i.quantity, 0),
      items: o.items.map((i) => ({
        id: i.id,
        productName: i.productNameSnapshot,
        variantName: i.variantNameSnapshot,
        quantity: i.quantity,
        totalCents: decimalToCents(i.totalPrice),
      })),
      latestPayment: o.payments[0]
        ? {
            receiptCode: o.payments[0].receiptCode,
            method: o.payments[0].method,
            status: o.payments[0].status,
            paidAt: o.payments[0].paidAt?.toISOString() ?? null,
          }
        : null,
      createdAt: o.createdAt.toISOString(),
    })),
    conversations: conversations.map((cv) => ({
      id: cv.id,
      phone: cv.phone,
      status: cv.status,
      unreadCount: cv.unreadCount,
      lastMessagePreview: cv.lastMessagePreview,
      lastMessageAt: cv.lastMessageAt.toISOString(),
      recentMessages: cv.messages.map((m) => ({
        id: m.id,
        direction: m.direction,
        content: m.content,
        createdAt: m.createdAt.toISOString(),
      })),
    })),
    createdAt: customer.createdAt.toISOString(),
  }
}

export async function upsertCustomerByPhone(
  tenantId: string,
  input: {
    name: string
    phone: string
    email?: string | null
    notes?: string | null
  },
  tx?: PrismaTx
) {
  const client = tx ?? prisma
  const phoneNormalized = normalizePhone(input.phone)
  if (!phoneNormalized || phoneNormalized.length < 8) {
    throw new ValidationError("Telefone do cliente inválido.")
  }

  const existing = await client.customer.findUnique({
    where: { tenantId_phoneNormalized: { tenantId, phoneNormalized } },
  })

  if (existing) {
    return client.customer.update({
      where: { id: existing.id },
      data: {
        name:
          existing.name === "Cliente WhatsApp" && input.name.trim()
            ? sanitizeText(input.name, 120)
            : existing.name,
        email: existing.email || input.email?.trim().toLowerCase() || null,
        deletedAt: null,
      },
    })
  }

  return client.customer.create({
    data: {
      tenantId,
      name: sanitizeText(input.name || "Cliente", 120),
      phone: input.phone.trim(),
      phoneNormalized,
      email: input.email?.trim().toLowerCase() || null,
      notes: input.notes ? sanitizeText(input.notes, 1000) : null,
      segment: CustomerSegment.NEW,
      tags: [],
      lgpdConsentAt: new Date(),
    },
  })
}

export async function createCustomer(
  actor: ActorContext,
  input: {
    name: string
    phone: string
    email?: string | null
    cpf?: string | null
    notes?: string | null
    tags?: string[]
    segment?: CustomerSegment
    preferences?: Record<string, unknown>
    address?: {
      label?: string
      street: string
      number: string
      complement?: string
      neighborhood: string
      city: string
      state: string
      zipCode?: string
      reference?: string
    }
  }
) {
  const phoneNormalized = normalizePhone(input.phone)
  if (!phoneNormalized || phoneNormalized.length < 8) {
    throw new ValidationError("Informe um telefone válido com DDD.")
  }

  const existing = await prisma.customer.findUnique({
    where: {
      tenantId_phoneNormalized: {
        tenantId: actor.tenantId,
        phoneNormalized,
      },
    },
  })

  if (existing && !existing.deletedAt) {
    throw new ConflictError("Já existe um cliente cadastrado com este telefone.")
  }

  const cleanCpf = input.cpf?.replace(/\D/g, "")
  const cpfEncrypted =
    cleanCpf && cleanCpf.length === 11 ? encryptSecret(cleanCpf) : null

  const customer = await prisma.customer.create({
    data: {
      tenantId: actor.tenantId,
      name: sanitizeText(input.name, 120),
      phone: input.phone.trim(),
      phoneNormalized,
      email: input.email?.trim().toLowerCase() || null,
      cpfEncrypted,
      notes: input.notes ? sanitizeText(input.notes, 1500) : null,
      tags: (input.tags ?? []).map((t) => sanitizeText(t, 40)).filter(Boolean),
      segment: input.segment ?? CustomerSegment.NEW,
      preferencesJson: (input.preferences ?? {}) as Prisma.InputJsonValue,
      lgpdConsentAt: new Date(),
      ...(input.address
        ? {
            addresses: {
              create: {
                tenantId: actor.tenantId,
                label: input.address.label || "Principal",
                street: sanitizeText(input.address.street, 200),
                number: sanitizeText(input.address.number, 30),
                complement: input.address.complement
                  ? sanitizeText(input.address.complement, 120)
                  : null,
                neighborhood: sanitizeText(input.address.neighborhood, 120),
                city: sanitizeText(input.address.city, 120),
                state: sanitizeText(input.address.state, 4).toUpperCase(),
                zipCode: input.address.zipCode || null,
                reference: input.address.reference || null,
                isDefault: true,
              },
            },
          }
        : {}),
    },
    include: { addresses: true },
  })

  publishRealtimeEvent(actor.tenantId, "customer.updated", {
    customerId: customer.id,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "CUSTOMER_CREATED",
    entityType: "CUSTOMER",
    entityId: customer.id,
    ipAddress: actor.ipAddress,
  })

  return customer
}

export async function updateCustomer(
  actor: ActorContext,
  customerId: string,
  input: {
    name?: string
    phone?: string
    email?: string | null
    cpf?: string | null
    notes?: string | null
    tags?: string[]
    segment?: CustomerSegment
    isBlocked?: boolean
    preferences?: Record<string, unknown>
  }
) {
  const existing = await prisma.customer.findFirst({
    where: { id: customerId, tenantId: actor.tenantId, deletedAt: null },
  })
  if (!existing) {
    throw new NotFoundError("Cliente não encontrado.")
  }

  let phoneNormalized = existing.phoneNormalized
  if (input.phone !== undefined) {
    phoneNormalized = normalizePhone(input.phone)
    if (!phoneNormalized || phoneNormalized.length < 8) {
      throw new ValidationError("Telefone inválido.")
    }
  }

  const data: Prisma.CustomerUpdateInput = {
    ...(input.name !== undefined ? { name: sanitizeText(input.name, 120) } : {}),
    ...(input.phone !== undefined
      ? { phone: input.phone.trim(), phoneNormalized }
      : {}),
    ...(input.email !== undefined
      ? { email: input.email ? input.email.trim().toLowerCase() : null }
      : {}),
    ...(input.notes !== undefined
      ? { notes: input.notes ? sanitizeText(input.notes, 1500) : null }
      : {}),
    ...(input.tags !== undefined
      ? { tags: input.tags.map((t) => sanitizeText(t, 40)).filter(Boolean) }
      : {}),
    ...(input.segment !== undefined ? { segment: input.segment } : {}),
    ...(input.isBlocked !== undefined ? { isBlocked: input.isBlocked } : {}),
    ...(input.preferences !== undefined
      ? { preferencesJson: input.preferences as Prisma.InputJsonValue }
      : {}),
  }

  if (input.cpf !== undefined) {
    const digits = input.cpf?.replace(/\D/g, "") || ""
    data.cpfEncrypted = digits.length === 11 ? encryptSecret(digits) : null
  }

  const updated = await prisma.customer.update({
    where: { id: existing.id },
    data,
  })

  publishRealtimeEvent(actor.tenantId, "customer.updated", {
    customerId: existing.id,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: input.isBlocked !== undefined
      ? input.isBlocked
        ? "CUSTOMER_BLOCKED"
        : "CUSTOMER_UNBLOCKED"
      : "CUSTOMER_UPDATED",
    entityType: "CUSTOMER",
    entityId: existing.id,
    ipAddress: actor.ipAddress,
  })

  return updated
}

export async function addCustomerAddress(
  actor: ActorContext,
  customerId: string,
  input: {
    label?: string
    street: string
    number: string
    complement?: string
    neighborhood: string
    city: string
    state: string
    zipCode?: string
    reference?: string
    isDefault?: boolean
  }
) {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId: actor.tenantId, deletedAt: null },
  })
  if (!customer) throw new NotFoundError("Cliente não encontrado.")

  return prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.customerAddress.updateMany({
        where: { customerId: customer.id, tenantId: actor.tenantId },
        data: { isDefault: false },
      })
    }

    return tx.customerAddress.create({
      data: {
        tenantId: actor.tenantId,
        customerId: customer.id,
        label: sanitizeText(input.label || "Endereço", 60),
        street: sanitizeText(input.street, 200),
        number: sanitizeText(input.number, 30),
        complement: input.complement ? sanitizeText(input.complement, 120) : null,
        neighborhood: sanitizeText(input.neighborhood, 120),
        city: sanitizeText(input.city, 120),
        state: sanitizeText(input.state, 4).toUpperCase(),
        zipCode: input.zipCode || null,
        reference: input.reference ? sanitizeText(input.reference, 200) : null,
        isDefault: Boolean(input.isDefault),
      },
    })
  })
}

/**
 * LGPD Right to Erasure / Anonymization — preserves fiscal/order integrity
 * while stripping all personal identifiable data of the data subject.
 */
export async function anonymizeCustomerLgpd(
  actor: ActorContext,
  customerId: string,
  reason = "Solicitação do titular (LGPD Art. 18)"
) {
  const existing = await prisma.customer.findFirst({
    where: { id: customerId, tenantId: actor.tenantId },
  })
  if (!existing) throw new NotFoundError("Cliente não encontrado.")

  const anonSuffix = existing.id.slice(0, 8)
  await prisma.$transaction(async (tx) => {
    await tx.customerAddress.deleteMany({
      where: { customerId: existing.id, tenantId: actor.tenantId },
    })
    await tx.customer.update({
      where: { id: existing.id },
      data: {
        name: `Titular Anonimizado #${anonSuffix}`,
        phone: `ANON-${anonSuffix}`,
        phoneNormalized: `anon_${existing.id}`,
        email: null,
        cpfEncrypted: null,
        notes: null,
        preferencesJson: {},
        tags: ["LGPD_ANONIMIZADO"],
        anonymizedAt: new Date(),
        isBlocked: true,
      },
    })
    await tx.order.updateMany({
      where: { customerId: existing.id, tenantId: actor.tenantId },
      data: {
        customerNameSnapshot: `Titular Anonimizado #${anonSuffix}`,
        customerPhoneSnapshot: null,
        deliveryAddressJson: Prisma.JsonNull,
      },
    })
    await tx.whatsAppConversation.updateMany({
      where: { customerId: existing.id, tenantId: actor.tenantId },
      data: {
        customerName: `Titular Anonimizado #${anonSuffix}`,
        phone: `ANON-${anonSuffix}`,
        waContactId: `anon_${existing.id}`,
        lastMessagePreview: "[Dados anonimizados LGPD]",
      },
    })
    const convIds = await tx.whatsAppConversation.findMany({
      where: { customerId: existing.id, tenantId: actor.tenantId },
      select: { id: true },
    })
    if (convIds.length > 0) {
      await tx.whatsAppMessage.updateMany({
        where: {
          tenantId: actor.tenantId,
          conversationId: { in: convIds.map((c) => c.id) },
        },
        data: { content: "[Conteúdo anonimizado conforme LGPD]", mediaUrl: null },
      })
    }
    await tx.cart.updateMany({
      where: { customerId: existing.id, tenantId: actor.tenantId },
      data: {
        customerName: `Titular Anonimizado #${anonSuffix}`,
        customerPhone: null,
        deliveryAddressJson: Prisma.JsonNull,
      },
    })
  })

  publishRealtimeEvent(actor.tenantId, "customer.updated", {
    customerId: existing.id,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "CUSTOMER_LGPD_ANONYMIZED",
    entityType: "CUSTOMER",
    entityId: existing.id,
    ipAddress: actor.ipAddress,
    metadata: { reason },
  })

  return { ok: true, customerId: existing.id }
}

export async function exportCustomerDataLgpd(
  actor: ActorContext,
  customerId: string
) {
  const detail = await getCustomerDetail(actor.tenantId, customerId)

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "CUSTOMER_LGPD_EXPORTED",
    entityType: "CUSTOMER",
    entityId: customerId,
    ipAddress: actor.ipAddress,
  })

  return {
    exportedAt: new Date().toISOString(),
    legalBasis: "LGPD Art. 18 — Portabilidade e acesso aos dados do titular",
    customer: detail,
  }
}
