import {
  IntegrationStatus,
  IntegrationType,
  OrderPaymentStatus,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  Prisma,
} from "@prisma/client"
import { prisma, centsToDecimal, decimalToCents } from "../prisma"
import {
  decryptSecret,
  encryptSecret,
  generateReferenceCode,
  verifyHmacSha256,
} from "../security/crypto"
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../errors"
import type { ActorContext } from "../auth/session"
import { recordAuditLog } from "./audit.service"
import { publishRealtimeEvent } from "../realtime/event-bus"
import { logger } from "../logger"

interface ProviderConfig {
  accessToken?: string
  publicKey?: string
  webhookSecret?: string
  sandbox?: boolean
}

async function loadProviderConfig(
  tenantId: string,
  provider: PaymentProvider
): Promise<{ configured: boolean; config: ProviderConfig }> {
  if (provider === PaymentProvider.MANUAL) {
    return { configured: true, config: {} }
  }

  const integrationType =
    provider === PaymentProvider.MERCADO_PAGO
      ? IntegrationType.MERCADO_PAGO
      : IntegrationType.PAGARME

  const integration = await prisma.integration.findUnique({
    where: { tenantId_type: { tenantId, type: integrationType } },
  })

  if (integration?.configEncrypted) {
    try {
      const parsed = JSON.parse(decryptSecret(integration.configEncrypted)) as ProviderConfig
      const webhookSecret = integration.webhookSecretEncrypted
        ? decryptSecret(integration.webhookSecretEncrypted)
        : parsed.webhookSecret
      if (parsed.accessToken) {
        return {
          configured: true,
          config: { ...parsed, webhookSecret },
        }
      }
    } catch {
      // fall through to env fallback
    }
  }

  if (provider === PaymentProvider.MERCADO_PAGO && process.env.MERCADO_PAGO_ACCESS_TOKEN) {
    return {
      configured: true,
      config: {
        accessToken: process.env.MERCADO_PAGO_ACCESS_TOKEN,
        publicKey: process.env.MERCADO_PAGO_PUBLIC_KEY,
        webhookSecret: process.env.MERCADO_PAGO_WEBHOOK_SECRET,
      },
    }
  }

  if (provider === PaymentProvider.PAGARME && process.env.PAGARME_SECRET_KEY) {
    return {
      configured: true,
      config: {
        accessToken: process.env.PAGARME_SECRET_KEY,
        publicKey: process.env.PAGARME_PUBLIC_KEY,
        webhookSecret: process.env.PAGARME_WEBHOOK_SECRET,
      },
    }
  }

  return { configured: false, config: {} }
}

export async function configurePaymentIntegration(
  actor: ActorContext,
  input: {
    provider: "MERCADO_PAGO" | "PAGARME"
    accessToken: string
    publicKey?: string
    webhookSecret?: string
    sandbox?: boolean
  }
) {
  const type =
    input.provider === "MERCADO_PAGO"
      ? IntegrationType.MERCADO_PAGO
      : IntegrationType.PAGARME

  const hasToken = Boolean(input.accessToken.trim())
  const encryptedConfig = hasToken
    ? encryptSecret(
        JSON.stringify({
          accessToken: input.accessToken.trim(),
          publicKey: input.publicKey?.trim() || "",
          sandbox: Boolean(input.sandbox),
        })
      )
    : null
  const encryptedWebhook = input.webhookSecret?.trim()
    ? encryptSecret(input.webhookSecret.trim())
    : null

  const integration = await prisma.integration.upsert({
    where: { tenantId_type: { tenantId: actor.tenantId, type } },
    update: {
      status: hasToken ? IntegrationStatus.CONFIGURED : IntegrationStatus.NOT_CONFIGURED,
      configEncrypted: encryptedConfig,
      webhookSecretEncrypted: encryptedWebhook,
      publicConfigJson: {
        publicKeyConfigured: Boolean(input.publicKey?.trim()),
        webhookSecretConfigured: Boolean(input.webhookSecret?.trim()),
        sandbox: Boolean(input.sandbox),
      },
      lastError: null,
    },
    create: {
      tenantId: actor.tenantId,
      storeId: actor.storeId,
      type,
      status: hasToken ? IntegrationStatus.CONFIGURED : IntegrationStatus.NOT_CONFIGURED,
      configEncrypted: encryptedConfig,
      webhookSecretEncrypted: encryptedWebhook,
      publicConfigJson: {
        publicKeyConfigured: Boolean(input.publicKey?.trim()),
        webhookSecretConfigured: Boolean(input.webhookSecret?.trim()),
        sandbox: Boolean(input.sandbox),
      },
    },
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "PAYMENT_INTEGRATION_CONFIGURED",
    entityType: "INTEGRATION",
    entityId: integration.id,
    ipAddress: actor.ipAddress,
    metadata: { provider: input.provider, status: integration.status },
  })

  return {
    id: integration.id,
    type: integration.type,
    status: integration.status,
    publicConfig: integration.publicConfigJson,
  }
}

export async function listPayments(
  tenantId: string,
  params: {
    search?: string
    status?: PaymentStatus | "ALL"
    method?: PaymentMethod | "ALL"
    page?: number
    pageSize?: number
  } = {}
) {
  const page = Math.max(1, params.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25))
  const search = params.search?.trim()

  const where: Prisma.PaymentWhereInput = {
    tenantId,
    ...(params.status && params.status !== "ALL" ? { status: params.status } : {}),
    ...(params.method && params.method !== "ALL" ? { method: params.method } : {}),
    ...(search
      ? {
          OR: [
            { receiptCode: { contains: search, mode: "insensitive" } },
            { externalId: { contains: search, mode: "insensitive" } },
            { order: { code: { contains: search, mode: "insensitive" } } },
            { order: { customerNameSnapshot: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  }

  const [total, payments, allTenantPayments] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        order: {
          select: { id: true, code: true, customerNameSnapshot: true, status: true },
        },
        refunds: { orderBy: { createdAt: "desc" } },
      },
    }),
    prisma.payment.findMany({
      where: { tenantId },
      select: { status: true, amount: true, feeAmount: true, refundedAmount: true },
    }),
  ])

  let grossCents = 0
  let pendingCents = 0
  let refundedCents = 0
  let feesCents = 0

  for (const p of allTenantPayments) {
    const amt = decimalToCents(p.amount)
    const fee = decimalToCents(p.feeAmount)
    const ref = decimalToCents(p.refundedAmount)
    if (p.status === PaymentStatus.APPROVED || p.status === PaymentStatus.PARTIALLY_REFUNDED) {
      grossCents += amt
      feesCents += fee
    }
    if (p.status === PaymentStatus.PENDING || p.status === PaymentStatus.PROCESSING) {
      pendingCents += amt
    }
    refundedCents += ref
  }

  return {
    summary: {
      grossCents,
      pendingCents,
      refundedCents,
      feesCents,
      netCents: Math.max(0, grossCents - feesCents - refundedCents),
    },
    items: payments.map((p) => ({
      id: p.id,
      receiptCode: p.receiptCode,
      orderId: p.orderId,
      orderCode: p.order.code,
      customerName: p.order.customerNameSnapshot,
      provider: p.provider,
      externalId: p.externalId,
      method: p.method,
      status: p.status,
      amountCents: decimalToCents(p.amount),
      feeCents: decimalToCents(p.feeAmount),
      netAmountCents: decimalToCents(p.netAmount),
      refundedCents: decimalToCents(p.refundedAmount),
      pixQrCode: p.pixQrCode,
      pixCopyPaste: p.pixCopyPaste,
      checkoutUrl: p.checkoutUrl,
      confirmedVia: p.confirmedVia,
      paidAt: p.paidAt?.toISOString() ?? null,
      expiresAt: p.expiresAt?.toISOString() ?? null,
      createdAt: p.createdAt.toISOString(),
      refunds: p.refunds.map((r) => ({
        id: r.id,
        amountCents: decimalToCents(r.amount),
        reason: r.reason,
        status: r.status,
        processedAt: r.processedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  }
}

function estimateFeeCents(method: PaymentMethod, amountCents: number): number {
  switch (method) {
    case PaymentMethod.PIX:
      return Math.round(amountCents * 0.0099)
    case PaymentMethod.CREDIT_CARD:
      return Math.round(amountCents * 0.0399)
    case PaymentMethod.DEBIT_CARD:
      return Math.round(amountCents * 0.0199)
    default:
      return 0
  }
}

export async function createCharge(
  actor: ActorContext,
  input: {
    orderId: string
    method: PaymentMethod
    provider?: PaymentProvider
    idempotencyKey?: string
    payerEmail?: string
  }
) {
  const idempotencyKey =
    input.idempotencyKey?.trim() ||
    `charge_${actor.tenantId}_${input.orderId}_${input.method}_${Date.now()}`

  const existingByKey = await prisma.payment.findUnique({
    where: { idempotencyKey },
  })
  if (existingByKey && existingByKey.tenantId === actor.tenantId) {
    return { payment: existingByKey, deduplicated: true }
  }

  const order = await prisma.order.findFirst({
    where: { id: input.orderId, tenantId: actor.tenantId, deletedAt: null },
    include: { customer: true },
  })
  if (!order) throw new NotFoundError("Pedido não encontrado.")
  if (order.status === "CANCELLED") {
    throw new ValidationError("Não é possível gerar cobrança para um pedido cancelado.")
  }

  const amountCents = decimalToCents(order.total)
  if (amountCents <= 0) {
    throw new ValidationError("O valor do pedido deve ser maior que zero.")
  }

  const provider =
    input.provider ??
    (input.method === PaymentMethod.CASH ||
    input.method === PaymentMethod.ON_DELIVERY ||
    input.method === PaymentMethod.ON_PICKUP
      ? PaymentProvider.MANUAL
      : PaymentProvider.MANUAL)

  let externalId: string | null = null
  let pixQrCode: string | null = null
  let pixCopyPaste: string | null = null
  let checkoutUrl: string | null = null
  let rawMetadata: Record<string, unknown> = {}

  if (provider !== PaymentProvider.MANUAL) {
    const { configured, config } = await loadProviderConfig(actor.tenantId, provider)
    if (!configured || !config.accessToken) {
      throw new ValidationError(
        `Credenciais do provedor ${provider} não configuradas. Configure na tela Administração > Integrações antes de criar cobranças online.`
      )
    }

    if (provider === PaymentProvider.MERCADO_PAGO) {
      const mpBody = {
        transaction_amount: Number((amountCents / 100).toFixed(2)),
        description: `Pedido ${order.code} - ${actor.tenantName}`,
        payment_method_id: input.method === PaymentMethod.PIX ? "pix" : undefined,
        external_reference: order.id,
        payer: {
          email: input.payerEmail || order.customer?.email || "cliente@profiza.com.br",
        },
      }
      const res = await fetch("https://api.mercadopago.com/v1/payments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.accessToken}`,
          "X-Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(mpBody),
      })
      const data = (await res.json()) as Record<string, unknown>
      if (!res.ok) {
        logger.warn("Mercado Pago charge failed", { status: res.status, orderId: order.id })
        throw new ValidationError(
          `Mercado Pago recusou a criação da cobrança (HTTP ${res.status}). Verifique as credenciais.`
        )
      }
      externalId = String(data.id ?? "")
      const poi = (data.point_of_interaction as Record<string, Record<string, string>> | undefined)?.transaction_data
      pixQrCode = poi?.qr_code_base64 ?? null
      pixCopyPaste = poi?.qr_code ?? null
      checkoutUrl = poi?.ticket_url ?? null
      rawMetadata = { providerStatus: data.status }
    } else if (provider === PaymentProvider.PAGARME) {
      const authHeader = Buffer.from(`${config.accessToken}:`).toString("base64")
      const pmBody = {
        code: order.code,
        items: [
          {
            amount: amountCents,
            description: `Pedido ${order.code}`,
            quantity: 1,
          },
        ],
        customer: {
          name: order.customerNameSnapshot,
          email: input.payerEmail || order.customer?.email || "cliente@profiza.com.br",
          type: "individual",
        },
        payments: [
          {
            payment_method: input.method === PaymentMethod.PIX ? "pix" : "checkout",
            amount: amountCents,
            ...(input.method === PaymentMethod.PIX ? { pix: { expires_in: 1800 } } : {}),
          },
        ],
      }
      const res = await fetch("https://api.pagar.me/core/v5/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${authHeader}`,
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(pmBody),
      })
      const data = (await res.json()) as Record<string, unknown>
      if (!res.ok) {
        logger.warn("Pagar.me charge failed", { status: res.status, orderId: order.id })
        throw new ValidationError(
          `Pagar.me recusou a criação da cobrança (HTTP ${res.status}). Verifique as credenciais.`
        )
      }
      externalId = String(data.id ?? "")
      const charges = data.charges as Array<Record<string, unknown>> | undefined
      const lastTx = charges?.[0]?.last_transaction as Record<string, string> | undefined
      pixQrCode = lastTx?.qr_code_url ?? null
      pixCopyPaste = lastTx?.qr_code ?? null
      rawMetadata = { providerStatus: data.status }
    }
  }

  const feeCents = estimateFeeCents(input.method, amountCents)
  const receiptCode = generateReferenceCode("PAY")

  const payment = await prisma.payment.create({
    data: {
      tenantId: actor.tenantId,
      orderId: order.id,
      customerId: order.customerId,
      provider,
      externalId,
      idempotencyKey,
      method: input.method,
      status: PaymentStatus.PENDING,
      amount: centsToDecimal(amountCents),
      feeAmount: centsToDecimal(feeCents),
      netAmount: centsToDecimal(Math.max(0, amountCents - feeCents)),
      pixQrCode,
      pixCopyPaste,
      checkoutUrl,
      receiptCode,
      rawMetadataJson: rawMetadata as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    },
  })

  publishRealtimeEvent(actor.tenantId, "payment.updated", {
    paymentId: payment.id,
    orderId: order.id,
    status: payment.status,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "PAYMENT_CREATED",
    entityType: "PAYMENT",
    entityId: payment.id,
    ipAddress: actor.ipAddress,
    metadata: { orderId: order.id, method: input.method, provider, amountCents },
  })

  return { payment, deduplicated: false }
}

/**
 * Authoritative webhook confirmation — validates HMAC-SHA256 signature and
 * deduplicates events so forged or replayed webhooks never approve payments.
 */
export async function processPaymentWebhook(input: {
  provider: "MERCADO_PAGO" | "PAGARME"
  rawBody: string
  signatureHeader: string | null
  payload: Record<string, unknown>
}) {
  const providerEnum =
    input.provider === "MERCADO_PAGO"
      ? PaymentProvider.MERCADO_PAGO
      : PaymentProvider.PAGARME

  const externalEventId = String(
    input.payload.id ||
      (input.payload.data as Record<string, unknown> | undefined)?.id ||
      ""
  )
  const externalPaymentId = String(
    (input.payload.data as Record<string, unknown> | undefined)?.id ||
      input.payload.payment_id ||
      input.payload.order_id ||
      ""
  )
  const rawStatus = String(
    (input.payload.data as Record<string, unknown> | undefined)?.status ||
      input.payload.status ||
      input.payload.action ||
      ""
  ).toLowerCase()

  if (!externalEventId || !externalPaymentId) {
    throw new ValidationError("Payload de webhook de pagamento incompleto.")
  }

  // Deduplication check
  const duplicate = await prisma.webhookEvent.findUnique({
    where: {
      provider_externalEventId: {
        provider: input.provider,
        externalEventId,
      },
    },
  })
  if (duplicate) {
    return { processed: false, deduplicated: true }
  }

  const payment = await prisma.payment.findFirst({
    where: { provider: providerEnum, externalId: externalPaymentId },
  })

  // Resolve tenant webhook secret
  let webhookSecret =
    input.provider === "MERCADO_PAGO"
      ? process.env.MERCADO_PAGO_WEBHOOK_SECRET || ""
      : process.env.PAGARME_WEBHOOK_SECRET || ""

  if (payment) {
    const { config } = await loadProviderConfig(payment.tenantId, providerEnum)
    if (config.webhookSecret) webhookSecret = config.webhookSecret
  }

  const signatureValid =
    Boolean(webhookSecret) &&
    Boolean(input.signatureHeader) &&
    verifyHmacSha256(input.rawBody, webhookSecret, input.signatureHeader || "")

  await prisma.webhookEvent.create({
    data: {
      tenantId: payment?.tenantId ?? null,
      provider: input.provider,
      externalEventId,
      eventType: String(input.payload.type || input.payload.action || "payment.updated"),
      signatureValid,
      processed: false,
      payloadJson: input.payload as Prisma.InputJsonValue,
    },
  })

  if (!signatureValid) {
    throw new ValidationError("Assinatura do webhook de pagamento inválida ou ausente.")
  }

  if (!payment) {
    return { processed: false, reason: "PAYMENT_NOT_FOUND" }
  }

  let nextStatus: PaymentStatus | null = null
  let nextOrderPayStatus: OrderPaymentStatus | null = null

  if (["approved", "paid", "payment.paid", "succeeded"].includes(rawStatus)) {
    nextStatus = PaymentStatus.APPROVED
    nextOrderPayStatus = OrderPaymentStatus.PAID
  } else if (["rejected", "failed", "payment.failed"].includes(rawStatus)) {
    nextStatus = PaymentStatus.REJECTED
    nextOrderPayStatus = OrderPaymentStatus.FAILED
  } else if (["cancelled", "canceled"].includes(rawStatus)) {
    nextStatus = PaymentStatus.CANCELLED
    nextOrderPayStatus = OrderPaymentStatus.CANCELLED
  } else if (["refunded"].includes(rawStatus)) {
    nextStatus = PaymentStatus.REFUNDED
    nextOrderPayStatus = OrderPaymentStatus.REFUNDED
  }

  if (nextStatus && nextOrderPayStatus) {
    await prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: nextStatus!,
          confirmedVia: `WEBHOOK_${input.provider}`,
          ...(nextStatus === PaymentStatus.APPROVED ? { paidAt: new Date() } : {}),
        },
      })
      await tx.order.update({
        where: { id: payment.orderId },
        data: { paymentStatus: nextOrderPayStatus! },
      })
      await tx.webhookEvent.update({
        where: {
          provider_externalEventId: { provider: input.provider, externalEventId },
        },
        data: { processed: true },
      })
    })

    publishRealtimeEvent(payment.tenantId, "payment.updated", {
      paymentId: payment.id,
      orderId: payment.orderId,
      status: nextStatus,
    })
  }

  return { processed: true, paymentId: payment.id, status: nextStatus }
}

/**
 * Operator confirmation for cash / on-delivery / on-pickup / manual reconciled charges.
 */
export async function confirmManualPayment(actor: ActorContext, paymentId: string) {
  const existing = await prisma.payment.findFirst({
    where: { id: paymentId, tenantId: actor.tenantId },
  })
  if (!existing) throw new NotFoundError("Pagamento não encontrado.")

  if (existing.provider !== PaymentProvider.MANUAL) {
    throw new ValidationError(
      "Pagamentos de gateways externos devem ser confirmados exclusivamente via webhook assinado ou consulta autenticada ao provedor."
    )
  }

  if (existing.status === PaymentStatus.APPROVED) {
    throw new ConflictError("Este pagamento já foi confirmado.")
  }

  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.payment.update({
      where: { id: existing.id },
      data: {
        status: PaymentStatus.APPROVED,
        confirmedVia: `MANUAL_OPERATOR:${actor.email}`,
        paidAt: new Date(),
      },
    })
    await tx.order.update({
      where: { id: existing.orderId },
      data: { paymentStatus: OrderPaymentStatus.PAID },
    })
    return p
  })

  publishRealtimeEvent(actor.tenantId, "payment.updated", {
    paymentId: updated.id,
    orderId: updated.orderId,
    status: updated.status,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "PAYMENT_CONFIRMED_MANUAL",
    entityType: "PAYMENT",
    entityId: updated.id,
    ipAddress: actor.ipAddress,
  })

  return updated
}

export async function refundPayment(
  actor: ActorContext,
  paymentId: string,
  input: { amountCents?: number; reason: string }
) {
  const existing = await prisma.payment.findFirst({
    where: { id: paymentId, tenantId: actor.tenantId },
  })
  if (!existing) throw new NotFoundError("Pagamento não encontrado.")

  if (
    existing.status !== PaymentStatus.APPROVED &&
    existing.status !== PaymentStatus.PARTIALLY_REFUNDED
  ) {
    throw new ValidationError("Apenas pagamentos aprovados podem ser estornados.")
  }

  const totalCents = decimalToCents(existing.amount)
  const alreadyRefunded = decimalToCents(existing.refundedAmount)
  const remainingCents = totalCents - alreadyRefunded
  const refundCents = input.amountCents ?? remainingCents

  if (refundCents <= 0 || refundCents > remainingCents) {
    throw new ValidationError(
      `Valor de estorno inválido. Máximo disponível: R$ ${(remainingCents / 100).toFixed(2)}.`
    )
  }

  const nextRefunded = alreadyRefunded + refundCents
  const fullyRefunded = nextRefunded >= totalCents

  const result = await prisma.$transaction(async (tx) => {
    const refund = await tx.refund.create({
      data: {
        tenantId: actor.tenantId,
        paymentId: existing.id,
        orderId: existing.orderId,
        amount: centsToDecimal(refundCents),
        reason: input.reason.trim().slice(0, 400),
        status: "PROCESSED",
        requestedByUserId: actor.userId,
        processedAt: new Date(),
      },
    })

    const payment = await tx.payment.update({
      where: { id: existing.id },
      data: {
        refundedAmount: centsToDecimal(nextRefunded),
        status: fullyRefunded
          ? PaymentStatus.REFUNDED
          : PaymentStatus.PARTIALLY_REFUNDED,
      },
    })

    await tx.order.update({
      where: { id: existing.orderId },
      data: {
        paymentStatus: fullyRefunded
          ? OrderPaymentStatus.REFUNDED
          : OrderPaymentStatus.PARTIALLY_REFUNDED,
      },
    })

    return { payment, refund }
  })

  publishRealtimeEvent(actor.tenantId, "payment.updated", {
    paymentId: existing.id,
    orderId: existing.orderId,
    status: result.payment.status,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "PAYMENT_REFUNDED",
    entityType: "PAYMENT",
    entityId: existing.id,
    ipAddress: actor.ipAddress,
    metadata: { refundCents, reason: input.reason },
  })

  return result
}
