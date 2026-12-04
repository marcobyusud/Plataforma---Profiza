import { OrderStatus, PaymentStatus } from "@prisma/client"
import { prisma, decimalToCents } from "../prisma"
import { buildCsv, formatBRL } from "../utils/format"
import { ValidationError } from "../errors"

const REPORT_TZ = process.env.APP_TIMEZONE || "America/Sao_Paulo"

function formatDateKeyInTz(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: REPORT_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date)
  const y = parts.find((p) => p.type === "year")?.value ?? "1970"
  const m = parts.find((p) => p.type === "month")?.value ?? "01"
  const d = parts.find((p) => p.type === "day")?.value ?? "01"
  return `${y}-${m}-${d}`
}

function getHourInTz(date: Date): number {
  const str = new Intl.DateTimeFormat("en-US", {
    timeZone: REPORT_TZ,
    hour: "2-digit",
    hour12: false,
  }).format(date)
  const n = Number.parseInt(str, 10)
  return Number.isFinite(n) ? n % 24 : 0
}

export type ReportPreset =
  | "today"
  | "yesterday"
  | "7d"
  | "30d"
  | "this_month"
  | "last_month"
  | "custom"

export function resolveDateRange(
  preset: ReportPreset = "30d",
  customFrom?: string | null,
  customTo?: string | null
): { from: Date; to: Date; prevFrom: Date; prevTo: Date; label: string } {
  const now = new Date()
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0)
  const endOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999)

  let from: Date
  let to: Date = endOfDay(now)
  let label = "Últimos 30 dias"

  switch (preset) {
    case "today":
      from = startOfDay(now)
      label = "Hoje"
      break
    case "yesterday": {
      const y = new Date(now)
      y.setDate(y.getDate() - 1)
      from = startOfDay(y)
      to = endOfDay(y)
      label = "Ontem"
      break
    }
    case "7d": {
      const d = new Date(now)
      d.setDate(d.getDate() - 6)
      from = startOfDay(d)
      label = "Últimos 7 dias"
      break
    }
    case "this_month":
      from = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0)
      label = "Este mês"
      break
    case "last_month":
      from = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0)
      to = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999)
      label = "Mês anterior"
      break
    case "custom": {
      const parsedFrom = customFrom ? new Date(customFrom) : new Date(now.getTime() - 29 * 86400 * 1000)
      const parsedTo = customTo ? new Date(customTo) : now
      if (Number.isNaN(parsedFrom.getTime()) || Number.isNaN(parsedTo.getTime())) {
        throw new ValidationError("Datas do período personalizado são inválidas.")
      }
      from = startOfDay(parsedFrom)
      to = endOfDay(parsedTo)
      if (from > to) {
        throw new ValidationError("A data inicial deve ser anterior ou igual à data final.")
      }
      if (to.getTime() - from.getTime() > 366 * 86400 * 1000) {
        throw new ValidationError("O intervalo máximo para relatórios personalizados é de 366 dias.")
      }
      label = `${from.toLocaleDateString("pt-BR")} — ${to.toLocaleDateString("pt-BR")}`
      break
    }
    case "30d":
    default: {
      const d = new Date(now)
      d.setDate(d.getDate() - 29)
      from = startOfDay(d)
      label = "Últimos 30 dias"
      break
    }
  }

  const spanMs = Math.max(86400 * 1000, to.getTime() - from.getTime() + 1)
  const prevTo = new Date(from.getTime() - 1)
  const prevFrom = new Date(prevTo.getTime() - spanMs + 1)

  return { from, to, prevFrom, prevTo, label }
}

function pctChange(current: number, previous: number): { change: string; trend: "up" | "down" } {
  if (previous <= 0) {
    return current > 0
      ? { change: "+100%", trend: "up" }
      : { change: "0%", trend: "up" }
  }
  const diff = ((current - previous) / previous) * 100
  const rounded = Math.round(diff * 10) / 10
  return {
    change: `${rounded >= 0 ? "+" : ""}${rounded}%`,
    trend: rounded >= 0 ? "up" : "down",
  }
}

export async function getAnalyticsReport(
  tenantId: string,
  params: {
    preset?: ReportPreset
    from?: string | null
    to?: string | null
    storeId?: string
  } = {}
) {
  const range = resolveDateRange(params.preset ?? "30d", params.from, params.to)
  const storeFilter = params.storeId ? { storeId: params.storeId } : {}

  const [currentOrders, prevOrders, currentPayments, currentRefunds, activeCustomersCount] =
    await Promise.all([
      prisma.order.findMany({
        where: {
          tenantId,
          deletedAt: null,
          ...storeFilter,
          createdAt: { gte: range.from, lte: range.to },
        },
        include: {
          items: {
            include: {
              product: {
                select: {
                  id: true,
                  category: { select: { name: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.order.findMany({
        where: {
          tenantId,
          deletedAt: null,
          ...storeFilter,
          createdAt: { gte: range.prevFrom, lte: range.prevTo },
        },
        select: { id: true, status: true, total: true },
      }),
      prisma.payment.findMany({
        where: {
          tenantId,
          createdAt: { gte: range.from, lte: range.to },
        },
        select: { method: true, status: true, amount: true, feeAmount: true, refundedAmount: true },
      }),
      prisma.refund.findMany({
        where: {
          tenantId,
          createdAt: { gte: range.from, lte: range.to },
        },
        select: { amount: true, orderId: true },
      }),
      prisma.customer.count({ where: { tenantId, deletedAt: null } }),
    ])

  // Valid vs cancelled orders
  const validOrders = currentOrders.filter((o) => o.status !== OrderStatus.CANCELLED)
  const cancelledOrders = currentOrders.filter((o) => o.status === OrderStatus.CANCELLED)
  const validOrderIds = new Set(validOrders.map((o) => o.id))
  const prevValidOrders = prevOrders.filter((o) => o.status !== OrderStatus.CANCELLED)

  const grossRevenueCents = validOrders.reduce((s, o) => s + decimalToCents(o.total), 0)
  const prevRevenueCents = prevValidOrders.reduce((s, o) => s + decimalToCents(o.total), 0)

  const refundsCents = currentRefunds.reduce((s, r) => s + decimalToCents(r.amount), 0)
  // Avoid double-subtracting refunds belonging to already-excluded CANCELLED orders
  const refundsOnValidOrdersCents = currentRefunds
    .filter((r) => validOrderIds.has(r.orderId))
    .reduce((s, r) => s + decimalToCents(r.amount), 0)
  const feesCents = currentPayments
    .filter((p) => p.status === PaymentStatus.APPROVED || p.status === PaymentStatus.PARTIALLY_REFUNDED)
    .reduce((s, p) => s + decimalToCents(p.feeAmount), 0)
  const netRevenueCents = Math.max(0, grossRevenueCents - refundsOnValidOrdersCents - feesCents)

  const avgTicketCents =
    validOrders.length > 0 ? Math.round(grossRevenueCents / validOrders.length) : 0
  const prevAvgTicketCents =
    prevValidOrders.length > 0 ? Math.round(prevRevenueCents / prevValidOrders.length) : 0

  const deliveredItemsCount = validOrders.reduce(
    (sum, o) => sum + o.items.reduce((s, i) => s + i.quantity, 0),
    0
  )

  const cancellationRatePct =
    currentOrders.length > 0
      ? Math.round((cancelledOrders.length / currentOrders.length) * 1000) / 10
      : 0

  const refundRatePct =
    grossRevenueCents > 0
      ? Math.round((refundsCents / grossRevenueCents) * 1000) / 10
      : 0

  // Average prep time in minutes (confirmed -> ready)
  const prepSamples = validOrders
    .filter((o) => o.confirmedAt && o.readyAt)
    .map((o) => (o.readyAt!.getTime() - o.confirmedAt!.getTime()) / 60000)
    .filter((m) => m >= 0 && m < 300)
  const avgPrepMinutes =
    prepSamples.length > 0
      ? Math.round(prepSamples.reduce((a, b) => a + b, 0) / prepSamples.length)
      : 0

  // Daily revenue chart series (using consistent APP_TIMEZONE)
  const dailyMap = new Map<string, { label: string; revenue: number; orders: number }>()
  const cursor = new Date(range.from)
  let guard = 0
  while (cursor <= range.to && guard < 90) {
    const key = formatDateKeyInTz(cursor)
    const label = cursor.toLocaleDateString("pt-BR", {
      timeZone: REPORT_TZ,
      day: "2-digit",
      month: "2-digit",
    })
    if (!dailyMap.has(key)) {
      dailyMap.set(key, { label, revenue: 0, orders: 0 })
    }
    cursor.setDate(cursor.getDate() + 1)
    guard += 1
  }

  for (const o of validOrders) {
    const key = formatDateKeyInTz(o.createdAt)
    const entry = dailyMap.get(key)
    if (entry) {
      entry.revenue += decimalToCents(o.total) / 100
      entry.orders += 1
    }
  }

  // Category breakdown & top products
  const categoryMap = new Map<string, { name: string; revenueCents: number; qty: number }>()
  const productMap = new Map<string, { name: string; revenueCents: number; qty: number }>()

  for (const o of validOrders) {
    for (const item of o.items) {
      const catName = item.product?.category?.name || "Outros"
      const cat = categoryMap.get(catName) ?? { name: catName, revenueCents: 0, qty: 0 }
      cat.revenueCents += decimalToCents(item.totalPrice)
      cat.qty += item.quantity
      categoryMap.set(catName, cat)

      const prod = productMap.get(item.productNameSnapshot) ?? {
        name: item.productNameSnapshot,
        revenueCents: 0,
        qty: 0,
      }
      prod.revenueCents += decimalToCents(item.totalPrice)
      prod.qty += item.quantity
      productMap.set(item.productNameSnapshot, prod)
    }
  }

  const totalCatRevenue = Array.from(categoryMap.values()).reduce(
    (s, c) => s + c.revenueCents,
    0
  )
  const categories = Array.from(categoryMap.values())
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .map((c) => ({
      ...c,
      sharePct:
        totalCatRevenue > 0 ? Math.round((c.revenueCents / totalCatRevenue) * 100) : 0,
    }))

  const topProducts = Array.from(productMap.values())
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 10)

  // Channels breakdown
  const channelMap = new Map<string, { channel: string; orders: number; revenueCents: number }>()
  for (const o of validOrders) {
    const ch = channelMap.get(o.origin) ?? { channel: o.origin, orders: 0, revenueCents: 0 }
    ch.orders += 1
    ch.revenueCents += decimalToCents(o.total)
    channelMap.set(o.origin, ch)
  }

  // Payment methods breakdown
  const methodMap = new Map<string, { method: string; count: number; amountCents: number }>()
  for (const o of validOrders) {
    const m = methodMap.get(o.paymentMethod) ?? {
      method: o.paymentMethod,
      count: 0,
      amountCents: 0,
    }
    m.count += 1
    m.amountCents += decimalToCents(o.total)
    methodMap.set(o.paymentMethod, m)
  }

  // Peak hours histogram (0..23)
  const hours = Array.from({ length: 24 }, (_, h) => ({
    hour: `${String(h).padStart(2, "0")}h`,
    orders: 0,
    revenueCents: 0,
  }))
  for (const o of validOrders) {
    const h = getHourInTz(o.createdAt)
    hours[h].orders += 1
    hours[h].revenueCents += decimalToCents(o.total)
  }

  // Order status counts
  const statusCounts: Record<string, number> = {}
  for (const o of currentOrders) {
    statusCounts[o.status] = (statusCounts[o.status] ?? 0) + 1
  }

  return {
    period: {
      preset: params.preset ?? "30d",
      label: range.label,
      from: range.from.toISOString(),
      to: range.to.toISOString(),
    },
    kpis: {
      grossRevenueCents,
      netRevenueCents,
      revenueComparison: pctChange(grossRevenueCents, prevRevenueCents),
      ordersCount: validOrders.length,
      ordersComparison: pctChange(validOrders.length, prevValidOrders.length),
      cancelledCount: cancelledOrders.length,
      cancellationRatePct,
      refundsCount: currentRefunds.length,
      refundsCents,
      refundRatePct,
      feesCents,
      avgTicketCents,
      avgTicketComparison: pctChange(avgTicketCents, prevAvgTicketCents),
      activeCustomersCount,
      deliveredItemsCount,
      avgPrepMinutes,
    },
    dailySeries: Array.from(dailyMap.values()).map((d) => ({
      day: d.label,
      revenue: Number(d.revenue.toFixed(2)),
      orders: d.orders,
    })),
    statusCounts,
    categories,
    topProducts,
    channels: Array.from(channelMap.values()).sort((a, b) => b.revenueCents - a.revenueCents),
    paymentMethods: Array.from(methodMap.values()).sort((a, b) => b.amountCents - a.amountCents),
    peakHours: hours.filter((h) => h.orders > 0 || (Number.parseInt(h.hour, 10) >= 11 && Number.parseInt(h.hour, 10) <= 23)),
  }
}

export async function exportReportCsv(
  tenantId: string,
  params: {
    preset?: ReportPreset
    from?: string | null
    to?: string | null
    storeId?: string
  }
): Promise<string> {
  const range = resolveDateRange(params.preset ?? "30d", params.from, params.to)
  const orders = await prisma.order.findMany({
    where: {
      tenantId,
      deletedAt: null,
      ...(params.storeId ? { storeId: params.storeId } : {}),
      createdAt: { gte: range.from, lte: range.to },
    },
    orderBy: { createdAt: "desc" },
    include: { items: true },
  })

  return buildCsv(
    [
      "Pedido",
      "Data/Hora",
      "Cliente",
      "Canal",
      "Status",
      "Pagamento",
      "Status Pagamento",
      "Itens",
      "Subtotal",
      "Taxa Entrega",
      "Desconto",
      "Total",
    ],
    orders.map((o) => [
      o.code,
      o.createdAt.toLocaleString("pt-BR"),
      o.customerNameSnapshot,
      o.origin,
      o.status,
      o.paymentMethod,
      o.paymentStatus,
      o.items.reduce((s, i) => s + i.quantity, 0),
      formatBRL(decimalToCents(o.subtotal)),
      formatBRL(decimalToCents(o.deliveryFee)),
      formatBRL(decimalToCents(o.discount)),
      formatBRL(decimalToCents(o.total)),
    ])
  )
}
