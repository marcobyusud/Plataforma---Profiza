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

  const [total, payments, groupedTotals] = await Promise.all([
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
    prisma.payment.groupBy({
      by: ["status"],
      where: { tenantId },
      _sum: { amount: true, feeAmount: true, refundedAmount: true },
    }),
  ])

  let grossCents = 0
  let pendingCents = 0
  let refundedCents = 0
  let feesCents = 0

  for (const grp of groupedTotals) {
    const amt = decimalToCents(grp._sum.amount)
    const fee = decimalToCents(grp._sum.feeAmount)
    const ref = decimalToCents(grp._sum.refundedAmount)
    if (
      grp.status === PaymentStatus.APPROVED ||
      grp.status === PaymentStatus.PARTIALLY_REFUNDED
    ) {
      grossCents += amt
      feesCents += fee
    }
    if (
      grp.status === PaymentStatus.PENDING ||
      grp.status === PaymentStatus.PROCESSING
    ) {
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

  const existingByKey = await prisma.payment.findFirst({
    where: { tenantId: actor.tenantId, idempotencyKey },
  })
  if (existingByKey) {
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

  const provider = input.provider ?? PaymentProvider.MANUAL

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
      if (input.method === PaymentMethod.PIX) {
        const mpBody = {
          transaction_amount: Number((amountCents / 100).toFixed(2)),
          description: `Pedido ${order.code} - ${actor.tenantName}`,
          payment_method_id: "pix",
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
          signal: AbortSignal.timeout(10_000),
        })
        const data = (await res.json()) as Record<string, unknown>
        if (!res.ok) {
          logger.warn("Mercado Pago Pix charge failed", { status: res.status, orderId: order.id })
          throw new ValidationError(
            `Mercado Pago recusou a criação da cobrança Pix (HTTP ${res.status}). Verifique as credenciais.`
          )
        }
        externalId = String(data.id ?? "")
        const poi = (data.point_of_interaction as Record<string, Record<string, string>> | undefined)?.transaction_data
        pixQrCode = poi?.qr_code_base64 ?? null
        pixCopyPaste = poi?.qr_code ?? null
        checkoutUrl = poi?.ticket_url ?? null
        rawMetadata = { providerStatus: data.status }
      } else {
        // Card / Checkout Pro link via Mercado Pago Preferences API
        const prefBody = {
          items: [
            {
              title: `Pedido ${order.code} - ${actor.tenantName}`,
              quantity: 1,
              currency_id: "BRL",
              unit_price: Number((amountCents / 100).toFixed(2)),
            },
          ],
          external_reference: order.id,
          payer: {
            email: input.payerEmail || order.customer?.email || "cliente@profiza.com.br",
          },
        }
        const res = await fetch("https://api.mercadopago.com/checkout/preferences", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.accessToken}`,
          },
          body: JSON.stringify(prefBody),
          signal: AbortSignal.timeout(10_000),
        })
        const data = (await res.json()) as Record<string, unknown>
        if (!res.ok) {
          logger.warn("Mercado Pago Checkout Pro failed", { status: res.status, orderId: order.id })
          throw new ValidationError(
            `Mercado Pago recusou a criação do link de pagamento (HTTP ${res.status}).`
          )
        }
        externalId = String(data.id ?? "")
        checkoutUrl = String(data.init_point ?? data.sandbox_init_point ?? "") || null
        rawMetadata = { preferenceId: externalId }
      }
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
            ...(input.method === PaymentMethod.PIX
              ? { pix: { expires_in: 1800 } }
              : {
                  checkout: {
                    expires_in: 1800,
                    accepted_payment_methods: ["credit_card", "pix"],
                  },
                }),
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
        signal: AbortSignal.timeout(10_000),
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
      const checkouts = data.checkouts as Array<Record<string, string>> | undefined
      const firstChargeId = charges?.[0]?.id ? String(charges[0].id) : null
      const lastTx = charges?.[0]?.last_transaction as Record<string, string> | undefined
      pixQrCode = lastTx?.qr_code_url ?? null
      pixCopyPaste = lastTx?.qr_code ?? null
      checkoutUrl = checkouts?.[0]?.payment_url ?? null
      rawMetadata = { providerStatus: data.status, chargeId: firstChargeId }
    }
  }

  const feeCents = estimateFeeCents(input.method, amountCents)
  const receiptCode = generateReferenceCode("PAY")

  const payment = await prisma.$transaction(async (tx) => {
    // Replace any open automatic manual placeholder so /payments doesn't double-count pending totals
    await tx.payment.updateMany({
      where: {
        tenantId: actor.tenantId,
        orderId: order.id,
        provider: PaymentProvider.MANUAL,
        status: PaymentStatus.PENDING,
      },
      data: { status: PaymentStatus.CANCELLED },
    })

    const created = await tx.payment.create({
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

    // Sync preferred payment method on the linked order
    if (order.paymentStatus !== OrderPaymentStatus.PAID) {
      await tx.order.update({
        where: { id: order.id },
        data: { paymentMethod: input.method },
      })
    }

    return created
  })

  publishRealtimeEvent(actor.tenantId, "payment.updated", {
    paymentId: payment.id,
    orderId: order.id,
    status: payment.status,
  })
  publishRealtimeEvent(actor.tenantId, "order.updated", {
    orderId: order.id,
    paymentMethod: input.method,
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
function verifyMercadoPagoSignature(params: {
  signatureHeader: string
  secret: string
  dataId: string
  requestId: string | null
  rawBody: string
}): boolean {
  // Support Mercado Pago's official `ts=...,v1=...` manifest signature
  if (params.signatureHeader.includes("v1=") && params.signatureHeader.includes("ts=")) {
    const parts = Object.fromEntries(
      params.signatureHeader.split(",").map((kv) => {
        const idx = kv.indexOf("=")
        return idx === -1
          ? [kv.trim(), ""]
          : [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()]
      })
    )
    const ts = parts.ts
    const v1 = parts.v1
    if (!ts || !v1) return false
    const manifestParts = [`id:${params.dataId}`]
    if (params.requestId) manifestParts.push(`request-id:${params.requestId}`)
    manifestParts.push(`ts:${ts}`)
    const manifest = `${manifestParts.join(";")};`
    return verifyHmacSha256(manifest, params.secret, v1, "")
  }
  return verifyHmacSha256(params.rawBody, params.secret, params.signatureHeader)
}

export async function processPaymentWebhook(input: {
  provider: "MERCADO_PAGO" | "PAGARME"
  rawBody: string
  signatureHeader: string | null
  requestIdHeader?: string | null
  payload: Record<string, unknown>
}) {
  const providerEnum =
    input.provider === "MERCADO_PAGO"
      ? PaymentProvider.MERCADO_PAGO
      : PaymentProvider.PAGARME

  const payloadData = (input.payload.data as Record<string, unknown> | undefined) ?? {}
  const dataOrder = (payloadData.order as Record<string, unknown> | undefined) ?? {}

  const externalEventId = String(
    input.payload.id || payloadData.id || ""
  )
  const externalPaymentId = String(
    dataOrder.id ||
      payloadData.id ||
      input.payload.payment_id ||
      input.payload.order_id ||
      ""
  )
  let rawStatus = String(
    payloadData.status || input.payload.status || input.payload.action || ""
  ).toLowerCase()

  if (!externalEventId || !externalPaymentId) {
    throw new ValidationError("Payload de webhook de pagamento incompleto.")
  }

  const payment = await prisma.payment.findFirst({
    where: {
      provider: providerEnum,
      OR: [
        { externalId: externalPaymentId },
        ...(payloadData.id ? [{ externalId: String(payloadData.id) }] : []),
      ],
    },
  })

  // Resolve tenant webhook secret & accessToken
  let webhookSecret =
    input.provider === "MERCADO_PAGO"
      ? process.env.MERCADO_PAGO_WEBHOOK_SECRET || ""
      : process.env.PAGARME_WEBHOOK_SECRET || ""
  let accessToken = ""

  if (payment) {
    const { config } = await loadProviderConfig(payment.tenantId, providerEnum)
    if (config.webhookSecret) webhookSecret = config.webhookSecret
    if (config.accessToken) accessToken = config.accessToken
  }

  // Validate HMAC signature BEFORE recording WebhookEvent (prevents deduplication poisoning!)
  const signatureValid =
    Boolean(webhookSecret) &&
    Boolean(input.signatureHeader) &&
    (input.provider === "MERCADO_PAGO"
      ? verifyMercadoPagoSignature({
          signatureHeader: input.signatureHeader || "",
          secret: webhookSecret,
          dataId: String(payloadData.id || externalPaymentId),
          requestId: input.requestIdHeader ?? null,
          rawBody: input.rawBody,
        })
      : verifyHmacSha256(input.rawBody, webhookSecret, input.signatureHeader || ""))

  if (!signatureValid) {
    logger.warn("Payment webhook signature rejected", {
      provider: input.provider,
      externalEventId,
    })
    throw new ValidationError("Assinatura do webhook de pagamento inválida ou ausente.")
  }

  // Deduplication check ONLY after cryptographic signature verification
  const duplicate = await prisma.webhookEvent.findUnique({
    where: {
      provider_externalEventId: {
        provider: input.provider,
        externalEventId,
      },
    },
  })
  if (duplicate?.processed) {
    return { processed: false, deduplicated: true }
  }

  if (!duplicate) {
    await prisma.webhookEvent.create({
      data: {
        tenantId: payment?.tenantId ?? null,
        provider: input.provider,
        externalEventId,
        eventType: String(input.payload.type || input.payload.action || "payment.updated"),
        signatureValid: true,
        processed: false,
        payloadJson: input.payload as Prisma.InputJsonValue,
      },
    })
  }

  if (!payment) {
    return { processed: false, reason: "PAYMENT_NOT_FOUND" }
  }

  // For real Mercado Pago webhooks (`action: "payment.updated"`), fetch authoritative status from API
  if (
    input.provider === "MERCADO_PAGO" &&
    !["approved", "paid", "rejected", "cancelled", "canceled", "refunded"].includes(rawStatus) &&
    accessToken &&
    payloadData.id
  ) {
    try {
      const mpRes = await fetch(
        `https://api.mercadopago.com/v1/payments/${encodeURIComponent(String(payloadData.id))}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10_000),
        }
      )
      if (mpRes.ok) {
        const mpData = (await mpRes.json()) as { status?: string }
        if (mpData.status) {
          rawStatus = mpData.status.toLowerCase()
        }
      }
    } catch (err) {
      logger.warn("Failed to fetch Mercado Pago payment status", {
        paymentId: payment.id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  let nextStatus: PaymentStatus | null = null
  let nextOrderPayStatus: OrderPaymentStatus | null = null

  if (
    ["approved", "paid", "payment.paid", "charge.paid", "order.paid", "succeeded"].includes(
      rawStatus
    )
  ) {
    nextStatus = PaymentStatus.APPROVED
    nextOrderPayStatus = OrderPaymentStatus.PAID
  } else if (
    ["rejected", "failed", "payment.failed", "charge.payment_failed"].includes(rawStatus)
  ) {
    nextStatus = PaymentStatus.REJECTED
    nextOrderPayStatus = OrderPaymentStatus.FAILED
  } else if (["cancelled", "canceled", "charge.canceled", "order.canceled"].includes(rawStatus)) {
    nextStatus = PaymentStatus.CANCELLED
    nextOrderPayStatus = OrderPaymentStatus.CANCELLED
  } else if (["refunded", "charge.refunded"].includes(rawStatus)) {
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
        data: {
          paymentStatus: nextOrderPayStatus!,
          ...(nextStatus === PaymentStatus.APPROVED
            ? { paymentMethod: payment.method }
            : {}),
        },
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
    publishRealtimeEvent(payment.tenantId, "order.updated", {
      orderId: payment.orderId,
      paymentStatus: nextOrderPayStatus,
    })
    publishRealtimeEvent(payment.tenantId, "kitchen.updated", {
      orderId: payment.orderId,
    })
    publishRealtimeEvent(payment.tenantId, "customer.updated", {
      customerId: payment.customerId,
    })
  }

  return { processed: true, paymentId: payment.id, status: nextStatus }
}

/**
 * Operator confirmation for cash / pix / card machine / on-delivery / on-pickup payments.
 * Updates BOTH the Payment record and the linked Order (`paymentStatus: PAID` + actual `paymentMethod`),
 * and broadcasts realtime events to all pages (`/orders`, `/payments`, `/kitchen`, `/customers`, `/reports`, `/`).
 */
export async function confirmManualPayment(
  actor: ActorContext,
  paymentId: string,
  input?: { method?: PaymentMethod; note?: string | null }
) {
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

  const actualMethod = input?.method ?? existing.method
  const amountCents = decimalToCents(existing.amount)
  const feeCents = estimateFeeCents(actualMethod, amountCents)
  const existingMeta =
    existing.rawMetadataJson && typeof existing.rawMetadataJson === "object"
      ? (existing.rawMetadataJson as Record<string, unknown>)
      : {}
  const nextMeta = {
    ...existingMeta,
    ...(input?.note?.trim() ? { operatorNote: input.note.trim().slice(0, 300) } : {}),
    confirmedBy: actor.name,
  }

  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.payment.update({
      where: { id: existing.id },
      data: {
        method: actualMethod,
        feeAmount: centsToDecimal(feeCents),
        netAmount: centsToDecimal(Math.max(0, amountCents - feeCents)),
        status: PaymentStatus.APPROVED,
        confirmedVia: `MANUAL_OPERATOR:${actor.email}`,
        paidAt: new Date(),
        rawMetadataJson: nextMeta as Prisma.InputJsonValue,
      },
    })
    // Cancel any other leftover pending payments for this same order
    await tx.payment.updateMany({
      where: {
        tenantId: actor.tenantId,
        orderId: existing.orderId,
        id: { not: existing.id },
        status: { in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING] },
      },
      data: { status: PaymentStatus.CANCELLED },
    })
    await tx.order.update({
      where: { id: existing.orderId },
      data: {
        paymentStatus: OrderPaymentStatus.PAID,
        paymentMethod: actualMethod,
      },
    })
    return p
  })

  publishRealtimeEvent(actor.tenantId, "payment.updated", {
    paymentId: updated.id,
    orderId: updated.orderId,
    status: updated.status,
    method: actualMethod,
  })
  publishRealtimeEvent(actor.tenantId, "order.updated", {
    orderId: updated.orderId,
    paymentStatus: OrderPaymentStatus.PAID,
    paymentMethod: actualMethod,
  })
  publishRealtimeEvent(actor.tenantId, "kitchen.updated", {
    orderId: updated.orderId,
  })
  publishRealtimeEvent(actor.tenantId, "customer.updated", {
    customerId: updated.customerId,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "PAYMENT_CONFIRMED_MANUAL",
    entityType: "PAYMENT",
    entityId: updated.id,
    ipAddress: actor.ipAddress,
    metadata: { orderId: updated.orderId, method: actualMethod, note: input?.note ?? null },
  })

  return updated
}

/**
 * Pays an order directly from `/orders` or `/customers` drawer:
 * finds any pending manual payment for the order (or creates a new one), marks it APPROVED
 * with the chosen payment method (Pix, Cartão de Crédito/Débito, Dinheiro), and updates
 * the order from PENDING (devendo) to PAID (pago) across all screens in real time.
 */
export async function payOrderDirectly(
  actor: ActorContext,
  orderId: string,
  input: { method: PaymentMethod; note?: string | null }
) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, tenantId: actor.tenantId, deletedAt: null },
    include: {
      payments: { orderBy: { createdAt: "desc" } },
    },
  })
  if (!order) throw new NotFoundError("Pedido não encontrado.")
  if (order.status === "CANCELLED") {
    throw new ValidationError("Não é possível registrar pagamento para um pedido cancelado.")
  }
  if (order.paymentStatus === OrderPaymentStatus.PAID) {
    throw new ConflictError("Este pedido já está marcado como pago.")
  }

  const pendingManual = order.payments.find(
    (p) => p.provider === PaymentProvider.MANUAL && p.status === PaymentStatus.PENDING
  )
  if (pendingManual) {
    return confirmManualPayment(actor, pendingManual.id, input)
  }

  const amountCents = decimalToCents(order.total)
  const feeCents = estimateFeeCents(input.method, amountCents)
  const receiptCode = generateReferenceCode("PAY")

  const created = await prisma.$transaction(async (tx) => {
    await tx.payment.updateMany({
      where: {
        tenantId: actor.tenantId,
        orderId: order.id,
        status: { in: [PaymentStatus.PENDING, PaymentStatus.PROCESSING] },
      },
      data: { status: PaymentStatus.CANCELLED },
    })

    const p = await tx.payment.create({
      data: {
        tenantId: actor.tenantId,
        orderId: order.id,
        customerId: order.customerId,
        provider: PaymentProvider.MANUAL,
        idempotencyKey: `direct_pay_${order.id}_${Date.now()}`,
        method: input.method,
        status: PaymentStatus.APPROVED,
        amount: centsToDecimal(amountCents),
        feeAmount: centsToDecimal(feeCents),
        netAmount: centsToDecimal(Math.max(0, amountCents - feeCents)),
        receiptCode,
        confirmedVia: `MANUAL_OPERATOR:${actor.email}`,
        paidAt: new Date(),
        rawMetadataJson: {
          source: "DIRECT_ORDER_PAYMENT",
          confirmedBy: actor.name,
          ...(input.note?.trim() ? { operatorNote: input.note.trim().slice(0, 300) } : {}),
        },
      },
    })

    await tx.order.update({
      where: { id: order.id },
      data: {
        paymentStatus: OrderPaymentStatus.PAID,
        paymentMethod: input.method,
      },
    })

    return p
  })

  publishRealtimeEvent(actor.tenantId, "payment.updated", {
    paymentId: created.id,
    orderId: order.id,
    status: created.status,
    method: input.method,
  })
  publishRealtimeEvent(actor.tenantId, "order.updated", {
    orderId: order.id,
    paymentStatus: OrderPaymentStatus.PAID,
    paymentMethod: input.method,
  })
  publishRealtimeEvent(actor.tenantId, "kitchen.updated", {
    orderId: order.id,
  })
  publishRealtimeEvent(actor.tenantId, "customer.updated", {
    customerId: order.customerId,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "ORDER_PAID_DIRECT",
    entityType: "PAYMENT",
    entityId: created.id,
    ipAddress: actor.ipAddress,
    metadata: { orderId: order.id, method: input.method, amountCents, note: input.note ?? null },
  })

  return created
}

export async function refundPayment(
  actor: ActorContext,
  paymentId: string,
  input: { amountCents?: number; reason: string }
) {
  const precheck = await prisma.payment.findFirst({
    where: { id: paymentId, tenantId: actor.tenantId },
  })
  if (!precheck) throw new NotFoundError("Pagamento não encontrado.")

  if (
    precheck.status !== PaymentStatus.APPROVED &&
    precheck.status !== PaymentStatus.PARTIALLY_REFUNDED
  ) {
    throw new ValidationError("Apenas pagamentos aprovados podem ser estornados.")
  }

  const preRemaining =
    decimalToCents(precheck.amount) - decimalToCents(precheck.refundedAmount)
  const requestedCents = input.amountCents ?? preRemaining
  if (requestedCents <= 0 || requestedCents > preRemaining) {
    throw new ValidationError(
      `Valor de estorno inválido. Máximo disponível: R$ ${(preRemaining / 100).toFixed(2)}.`
    )
  }

  // Dispatch real refund to external gateway when charge is linked to MP or Pagar.me
  let externalRefundId: string | null = null
  if (precheck.provider !== PaymentProvider.MANUAL && precheck.externalId) {
    const { configured, config } = await loadProviderConfig(
      actor.tenantId,
      precheck.provider
    )
    if (!configured || !config.accessToken) {
      throw new ValidationError(
        `Credenciais do provedor ${precheck.provider} ausentes para processar estorno online.`
      )
    }
    if (precheck.provider === PaymentProvider.MERCADO_PAGO) {
      const mpRes = await fetch(
        `https://api.mercadopago.com/v1/payments/${encodeURIComponent(precheck.externalId)}/refunds`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.accessToken}`,
          },
          body: JSON.stringify({
            amount: Number((requestedCents / 100).toFixed(2)),
          }),
          signal: AbortSignal.timeout(10_000),
        }
      )
      const mpData = (await mpRes.json().catch(() => ({}))) as Record<string, unknown>
      if (!mpRes.ok) {
        throw new ValidationError(
          `Mercado Pago recusou o estorno (HTTP ${mpRes.status}).`
        )
      }
      externalRefundId = mpData.id ? String(mpData.id) : null
    } else if (precheck.provider === PaymentProvider.PAGARME) {
      const meta = (precheck.rawMetadataJson as Record<string, unknown> | null) ?? {}
      const chargeId = String(meta.chargeId || precheck.externalId)
      const authHeader = Buffer.from(`${config.accessToken}:`).toString("base64")
      const pmRes = await fetch(
        `https://api.pagar.me/core/v5/charges/${encodeURIComponent(chargeId)}`,
        {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${authHeader}`,
          },
          body: JSON.stringify({ amount: requestedCents }),
          signal: AbortSignal.timeout(10_000),
        }
      )
      const pmData = (await pmRes.json().catch(() => ({}))) as Record<string, unknown>
      if (!pmRes.ok) {
        throw new ValidationError(`Pagar.me recusou o estorno (HTTP ${pmRes.status}).`)
      }
      externalRefundId = pmData.id ? String(pmData.id) : null
    }
  }

  // Row-level lock inside transaction prevents concurrent double-refund race condition
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId} AND tenant_id = ${actor.tenantId} FOR UPDATE`
    const existing = await tx.payment.findFirst({
      where: { id: paymentId, tenantId: actor.tenantId },
    })
    if (!existing) throw new NotFoundError("Pagamento não encontrado.")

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

    const refund = await tx.refund.create({
      data: {
        tenantId: actor.tenantId,
        paymentId: existing.id,
        orderId: existing.orderId,
        externalId: externalRefundId,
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

    return { payment, refund, refundCents }
  })

  publishRealtimeEvent(actor.tenantId, "payment.updated", {
    paymentId: precheck.id,
    orderId: precheck.orderId,
    status: result.payment.status,
  })
  publishRealtimeEvent(actor.tenantId, "order.updated", {
    orderId: precheck.orderId,
    paymentStatus: result.payment.status,
  })
  publishRealtimeEvent(actor.tenantId, "customer.updated", {
    customerId: precheck.customerId,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "PAYMENT_REFUNDED",
    entityType: "PAYMENT",
    entityId: precheck.id,
    ipAddress: actor.ipAddress,
    metadata: { refundCents: result.refundCents, reason: input.reason, externalRefundId },
  })

  return { payment: result.payment, refund: result.refund }
}
