import {
  CartStatus,
  ConversationStatus,
  HandoffStatus,
  IntegrationStatus,
  IntegrationType,
  MessageDeliveryStatus,
  MessageDirection,
  MessageType,
  Prisma,
} from "@prisma/client"
import { prisma, decimalToCents } from "../prisma"
import {
  decryptSecret,
  encryptSecret,
  sha256,
  verifyHmacSha256,
} from "../security/crypto"
import { formatBRL, normalizePhone, sanitizeText } from "../utils/format"
import { NotFoundError, ValidationError } from "../errors"
import type { ActorContext } from "../auth/session"
import { upsertCustomerByPhone } from "./customers.service"
import { confirmCartToOrder, validateCartOnServer } from "./menu.service"
import { recordAuditLog } from "./audit.service"
import { publishRealtimeEvent } from "../realtime/event-bus"
import { getAppUrl } from "../env"
import { uploadTenantFile } from "../storage/storage.service"
import { parseDataUri } from "../utils/media-validation"
import { logger } from "../logger"

interface WhatsAppCredentials {
  phoneNumberId: string
  businessAccountId?: string
  accessToken: string
  appSecret?: string
  verifyToken?: string
  apiVersion: string
}

async function loadWhatsAppCredentials(
  tenantId: string
): Promise<{ configured: boolean; creds: WhatsAppCredentials | null }> {
  const integration = await prisma.integration.findUnique({
    where: {
      tenantId_type: { tenantId, type: IntegrationType.WHATSAPP_CLOUD },
    },
  })

  if (integration?.configEncrypted) {
    try {
      const parsed = JSON.parse(
        decryptSecret(integration.configEncrypted)
      ) as Partial<WhatsAppCredentials>
      const appSecret = integration.webhookSecretEncrypted
        ? decryptSecret(integration.webhookSecretEncrypted)
        : parsed.appSecret
      if (parsed.phoneNumberId && parsed.accessToken) {
        return {
          configured: true,
          creds: {
            phoneNumberId: parsed.phoneNumberId,
            businessAccountId: parsed.businessAccountId,
            accessToken: parsed.accessToken,
            appSecret,
            verifyToken: parsed.verifyToken,
            apiVersion: parsed.apiVersion || process.env.WHATSAPP_API_VERSION || "v21.0",
          },
        }
      }
    } catch {
      // fall through
    }
  }

  if (process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN) {
    return {
      configured: true,
      creds: {
        phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
        businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,
        accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
        appSecret: process.env.WHATSAPP_APP_SECRET,
        verifyToken: process.env.WHATSAPP_VERIFY_TOKEN,
        apiVersion: process.env.WHATSAPP_API_VERSION || "v21.0",
      },
    }
  }

  return { configured: false, creds: null }
}

// =============================================================================
// INTEGRATION CONFIGURATION & HEALTH CHECK
// =============================================================================

export async function configureWhatsAppIntegration(
  actor: ActorContext,
  input: {
    phoneNumberId: string
    businessAccountId?: string
    accessToken: string
    appSecret?: string
    verifyToken?: string
    apiVersion?: string
  }
) {
  const hasCore = Boolean(input.phoneNumberId.trim() && input.accessToken.trim())
  const configEncrypted = hasCore
    ? encryptSecret(
        JSON.stringify({
          phoneNumberId: input.phoneNumberId.trim(),
          businessAccountId: input.businessAccountId?.trim() || "",
          accessToken: input.accessToken.trim(),
          verifyToken: input.verifyToken?.trim() || "",
          apiVersion: input.apiVersion?.trim() || "v21.0",
        })
      )
    : null
  const webhookSecretEncrypted = input.appSecret?.trim()
    ? encryptSecret(input.appSecret.trim())
    : null

  const integration = await prisma.integration.upsert({
    where: {
      tenantId_type: {
        tenantId: actor.tenantId,
        type: IntegrationType.WHATSAPP_CLOUD,
      },
    },
    update: {
      status: hasCore ? IntegrationStatus.CONFIGURED : IntegrationStatus.NOT_CONFIGURED,
      configEncrypted,
      webhookSecretEncrypted,
      publicConfigJson: {
        phoneNumberId: input.phoneNumberId.trim(),
        businessAccountId: input.businessAccountId?.trim() || "",
        apiVersion: input.apiVersion?.trim() || "v21.0",
        appSecretConfigured: Boolean(input.appSecret?.trim()),
        verifyTokenConfigured: Boolean(input.verifyToken?.trim()),
      },
      lastError: null,
    },
    create: {
      tenantId: actor.tenantId,
      storeId: actor.storeId,
      type: IntegrationType.WHATSAPP_CLOUD,
      status: hasCore ? IntegrationStatus.CONFIGURED : IntegrationStatus.NOT_CONFIGURED,
      configEncrypted,
      webhookSecretEncrypted,
      publicConfigJson: {
        phoneNumberId: input.phoneNumberId.trim(),
        businessAccountId: input.businessAccountId?.trim() || "",
        apiVersion: input.apiVersion?.trim() || "v21.0",
        appSecretConfigured: Boolean(input.appSecret?.trim()),
        verifyTokenConfigured: Boolean(input.verifyToken?.trim()),
      },
    },
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "WHATSAPP_INTEGRATION_CONFIGURED",
    entityType: "INTEGRATION",
    entityId: integration.id,
    ipAddress: actor.ipAddress,
    metadata: { status: integration.status },
  })

  return integration
}

export async function testWhatsAppConnection(actor: ActorContext) {
  const { configured, creds } = await loadWhatsAppCredentials(actor.tenantId)
  if (!configured || !creds) {
    return {
      connected: false,
      status: IntegrationStatus.NOT_CONFIGURED,
      message:
        "Credenciais da Meta Cloud API não fornecidas (WHATSAPP_PHONE_NUMBER_ID e WHATSAPP_ACCESS_TOKEN).",
    }
  }

  try {
    const url = `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${creds.accessToken}` },
    })
    const data = (await res.json()) as Record<string, unknown>

    if (!res.ok) {
      const errMsg =
        (data.error as Record<string, string> | undefined)?.message ||
        `Meta Graph API retornou HTTP ${res.status}`
      await prisma.integration.updateMany({
        where: { tenantId: actor.tenantId, type: IntegrationType.WHATSAPP_CLOUD },
        data: {
          status: IntegrationStatus.ERROR,
          lastCheckedAt: new Date(),
          lastError: errMsg,
        },
      })
      return { connected: false, status: IntegrationStatus.ERROR, message: errMsg }
    }

    await prisma.integration.updateMany({
      where: { tenantId: actor.tenantId, type: IntegrationType.WHATSAPP_CLOUD },
      data: {
        status: IntegrationStatus.CONNECTED,
        lastCheckedAt: new Date(),
        lastError: null,
      },
    })

    return {
      connected: true,
      status: IntegrationStatus.CONNECTED,
      phoneInfo: {
        displayPhoneNumber: data.display_phone_number,
        verifiedName: data.verified_name,
        qualityRating: data.quality_rating,
      },
    }
  } catch (error) {
    const errMsg =
      error instanceof Error ? error.message : "Erro de rede ao conectar na Meta Cloud API"
    await prisma.integration.updateMany({
      where: { tenantId: actor.tenantId, type: IntegrationType.WHATSAPP_CLOUD },
      data: {
        status: IntegrationStatus.ERROR,
        lastCheckedAt: new Date(),
        lastError: errMsg,
      },
    })
    return { connected: false, status: IntegrationStatus.ERROR, message: errMsg }
  }
}

// =============================================================================
// META CLOUD API DISPATCHER (Real API call when configured; honest status if not)
// =============================================================================

async function uploadDataUriToMetaMedia(
  creds: WhatsAppCredentials,
  dataUri: string,
  filename?: string | null
): Promise<string> {
  const parsed = parseDataUri(dataUri)
  if (!parsed) {
    throw new Error("Mídia Base64 inválida para envio via Meta Cloud API.")
  }
  const form = new FormData()
  form.append("messaging_product", "whatsapp")
  form.append("type", parsed.mimeType)
  const blob = new Blob([new Uint8Array(parsed.buffer)], { type: parsed.mimeType })
  form.append("file", blob, filename || "media")

  const res = await fetch(
    `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/media`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${creds.accessToken}` },
      body: form,
      signal: AbortSignal.timeout(15_000),
    }
  )
  const json = (await res.json().catch(() => ({}))) as {
    id?: string
    error?: { message?: string }
  }
  if (!res.ok || !json.id) {
    throw new Error(json.error?.message || `Meta media upload HTTP ${res.status}`)
  }
  return json.id
}

async function resolveMetaMediaRef(
  creds: WhatsAppCredentials,
  mediaUrl: string,
  filename?: string | null
): Promise<{ id: string } | { link: string }> {
  if (mediaUrl.startsWith("data:")) {
    const id = await uploadDataUriToMetaMedia(creds, mediaUrl, filename)
    return { id }
  }
  const absUrl = mediaUrl.startsWith("http")
    ? mediaUrl
    : `${getAppUrl()}${mediaUrl}`
  return { link: absUrl }
}

async function dispatchMetaMessage(
  tenantId: string,
  payload: {
    toPhone: string
    messageType: MessageType
    content: string
    mediaUrl?: string | null
    mediaFilename?: string | null
    templateName?: string | null
    templateLanguage?: string | null
  }
): Promise<{
  providerMessageId: string | null
  deliveryStatus: MessageDeliveryStatus
  deliveryMode: "META_CLOUD_API" | "LOCAL_CREDENTIALS_MISSING" | "META_API_ERROR"
  error?: string
}> {
  const { configured, creds } = await loadWhatsAppCredentials(tenantId)
  if (!configured || !creds) {
    return {
      providerMessageId: null,
      deliveryStatus: MessageDeliveryStatus.PENDING,
      deliveryMode: "LOCAL_CREDENTIALS_MISSING",
      error: "Credenciais da WhatsApp Cloud API não configuradas. Mensagem salva localmente.",
    }
  }

  const endpoint = `https://graph.facebook.com/${creds.apiVersion}/${creds.phoneNumberId}/messages`

  try {
    let body: Record<string, unknown>

    if (payload.messageType === MessageType.TEMPLATE && payload.templateName) {
      body = {
        messaging_product: "whatsapp",
        to: normalizePhone(payload.toPhone),
        type: "template",
        template: {
          name: payload.templateName,
          language: { code: payload.templateLanguage || "pt_BR" },
        },
      }
    } else if (payload.messageType === MessageType.IMAGE && payload.mediaUrl) {
      const ref = await resolveMetaMediaRef(
        creds,
        payload.mediaUrl,
        payload.mediaFilename
      )
      body = {
        messaging_product: "whatsapp",
        to: normalizePhone(payload.toPhone),
        type: "image",
        image: { ...ref, caption: payload.content || undefined },
      }
    } else if (payload.messageType === MessageType.DOCUMENT && payload.mediaUrl) {
      const ref = await resolveMetaMediaRef(
        creds,
        payload.mediaUrl,
        payload.mediaFilename
      )
      body = {
        messaging_product: "whatsapp",
        to: normalizePhone(payload.toPhone),
        type: "document",
        document: {
          ...ref,
          filename: payload.mediaFilename || "documento",
          caption: payload.content || undefined,
        },
      }
    } else if (payload.messageType === MessageType.AUDIO && payload.mediaUrl) {
      const ref = await resolveMetaMediaRef(
        creds,
        payload.mediaUrl,
        payload.mediaFilename
      )
      body = {
        messaging_product: "whatsapp",
        to: normalizePhone(payload.toPhone),
        type: "audio",
        audio: ref,
      }
    } else {
      body = {
        messaging_product: "whatsapp",
        to: normalizePhone(payload.toPhone),
        type: "text",
        text: { preview_url: true, body: payload.content },
      }
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${creds.accessToken}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })
    const data = (await res.json()) as Record<string, unknown>
    if (!res.ok) {
      const errMsg =
        (data.error as Record<string, string> | undefined)?.message ||
        `HTTP ${res.status}`
      return {
        providerMessageId: null,
        deliveryStatus: MessageDeliveryStatus.FAILED,
        deliveryMode: "META_API_ERROR",
        error: errMsg,
      }
    }
    const messages = data.messages as Array<{ id: string }> | undefined
    return {
      providerMessageId: messages?.[0]?.id ?? null,
      deliveryStatus: MessageDeliveryStatus.SENT,
      deliveryMode: "META_CLOUD_API",
    }
  } catch (error) {
    return {
      providerMessageId: null,
      deliveryStatus: MessageDeliveryStatus.FAILED,
      deliveryMode: "META_API_ERROR",
      error: error instanceof Error ? error.message : "Erro de conexão com Meta API",
    }
  }
}

// =============================================================================
// INBOX QUERIES & OUTBOUND MESSAGING
// =============================================================================

export async function listConversations(
  tenantId: string,
  params: { search?: string; status?: ConversationStatus | "ALL" } = {}
) {
  const search = params.search?.trim()
  const where: Prisma.WhatsAppConversationWhereInput = {
    tenantId,
    ...(params.status === "ALL"
      ? {}
      : { status: params.status ?? ConversationStatus.OPEN }),
    ...(search
      ? {
          OR: [
            { customerName: { contains: search, mode: "insensitive" } },
            { phone: { contains: search } },
            { lastMessagePreview: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  }

  const [conversations, integration, templates, menuSettings] = await Promise.all([
    prisma.whatsAppConversation.findMany({
      where,
      orderBy: { lastMessageAt: "desc" },
      take: 100,
    }),
    prisma.integration.findUnique({
      where: { tenantId_type: { tenantId, type: IntegrationType.WHATSAPP_CLOUD } },
    }),
    prisma.whatsAppTemplate.findMany({
      where: { tenantId, status: "APPROVED" },
      orderBy: { name: "asc" },
    }),
    prisma.menuSettings.findFirst({
      where: { tenantId },
      select: { slug: true },
      orderBy: { createdAt: "asc" },
    }),
  ])

  const now = new Date()

  return {
    integrationStatus: integration?.status ?? IntegrationStatus.NOT_CONFIGURED,
    integrationLastError: integration?.lastError ?? null,
    integrationPublicConfig: (integration?.publicConfigJson as Record<string, unknown> | null) ?? {},
    menuSlug: menuSettings?.slug ?? null,
    templates,
    items: conversations.map((c) => ({
      id: c.id,
      customerId: c.customerId,
      customerName: c.customerName,
      phone: c.phone,
      status: c.status,
      unreadCount: c.unreadCount,
      lastMessagePreview: c.lastMessagePreview,
      lastMessageAt: c.lastMessageAt.toISOString(),
      serviceWindowOpen: Boolean(
        c.serviceWindowExpiresAt && c.serviceWindowExpiresAt > now
      ),
      serviceWindowExpiresAt: c.serviceWindowExpiresAt?.toISOString() ?? null,
      botState: c.botState,
      activeCartId: c.activeCartId,
    })),
  }
}

export async function getConversationDetail(tenantId: string, conversationId: string) {
  const conv = await prisma.whatsAppConversation.findFirst({
    where: { id: conversationId, tenantId },
    include: {
      messages: { orderBy: { createdAt: "desc" }, take: 200 },
      customer: {
        include: {
          orders: {
            where: { deletedAt: null },
            select: { id: true, code: true, total: true, status: true, createdAt: true },
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
  })
  if (!conv) throw new NotFoundError("Conversa não encontrada.")

  // Clear unread counter on open
  if (conv.unreadCount > 0) {
    await prisma.whatsAppConversation.update({
      where: { id: conv.id },
      data: { unreadCount: 0 },
    })
  }

  const validOrders = (conv.customer?.orders ?? []).filter((o) => o.status !== "CANCELLED")
  const totalSpentCents = validOrders.reduce((s, o) => s + decimalToCents(o.total), 0)

  return {
    id: conv.id,
    customerId: conv.customerId,
    customerName: conv.customerName,
    phone: conv.phone,
    status: conv.status,
    botState: conv.botState,
    activeCartId: conv.activeCartId,
    serviceWindowOpen: Boolean(
      conv.serviceWindowExpiresAt && conv.serviceWindowExpiresAt > new Date()
    ),
    serviceWindowExpiresAt: conv.serviceWindowExpiresAt?.toISOString() ?? null,
    customer: conv.customer
      ? {
          id: conv.customer.id,
          name: conv.customer.name,
          phone: conv.customer.phone,
          email: conv.customer.email,
          segment: conv.customer.segment,
          createdAt: conv.customer.createdAt.toISOString(),
          ordersCount: validOrders.length,
          totalSpentCents,
          recentOrders: conv.customer.orders.slice(0, 5).map((o) => ({
            id: o.id,
            code: o.code,
            status: o.status,
            totalCents: decimalToCents(o.total),
            createdAt: o.createdAt.toISOString(),
          })),
        }
      : null,
    messages: [...conv.messages].reverse().map((m) => ({
      id: m.id,
      direction: m.direction,
      messageType: m.messageType,
      content: m.content,
      mediaUrl: m.mediaUrl,
      mediaMimeType: m.mediaMimeType,
      mediaFilename: m.mediaFilename,
      deliveryStatus: m.deliveryStatus,
      metadata: m.metadataJson,
      createdAt: m.createdAt.toISOString(),
    })),
  }
}

export async function sendConversationMessage(
  actor: ActorContext,
  conversationId: string,
  input: {
    content: string
    messageType?: MessageType
    mediaUrl?: string | null
    mediaMimeType?: string | null
    mediaFilename?: string | null
    templateName?: string | null
  }
) {
  const conv = await prisma.whatsAppConversation.findFirst({
    where: { id: conversationId, tenantId: actor.tenantId },
  })
  if (!conv) throw new NotFoundError("Conversa não encontrada.")

  const msgType = input.messageType ?? MessageType.TEXT
  const windowOpen = Boolean(
    conv.serviceWindowExpiresAt && conv.serviceWindowExpiresAt > new Date()
  )

  // Enforce Meta 24h customer care window policy
  if (!windowOpen && msgType !== MessageType.TEMPLATE) {
    throw new ValidationError(
      "Janela de atendimento de 24h da Meta encerrada para esta conversa. Utilize um template aprovado para reabrir o contato."
    )
  }

  let content = sanitizeText(input.content, 4000)
  if (msgType === MessageType.TEMPLATE && input.templateName) {
    const tpl = await prisma.whatsAppTemplate.findUnique({
      where: {
        tenantId_name: { tenantId: actor.tenantId, name: input.templateName },
      },
    })
    if (!tpl || tpl.status !== "APPROVED") {
      throw new ValidationError("Template WhatsApp não encontrado ou não aprovado.")
    }
    if (!content) content = tpl.bodyText
  }

  if (!content && !input.mediaUrl) {
    throw new ValidationError("Digite uma mensagem ou anexe um arquivo.")
  }

  const dispatch = await dispatchMetaMessage(actor.tenantId, {
    toPhone: conv.phone,
    messageType: msgType,
    content,
    mediaUrl: input.mediaUrl,
    mediaFilename: input.mediaFilename,
    templateName: input.templateName,
  })

  const message = await prisma.whatsAppMessage.create({
    data: {
      tenantId: actor.tenantId,
      conversationId: conv.id,
      providerMessageId: dispatch.providerMessageId,
      direction: MessageDirection.OUTBOUND,
      messageType: msgType,
      content: content || input.mediaFilename || "[Mídia]",
      mediaUrl: input.mediaUrl ?? null,
      mediaMimeType: input.mediaMimeType ?? null,
      mediaFilename: input.mediaFilename ?? null,
      deliveryStatus: dispatch.deliveryStatus,
      metadataJson: {
        deliveryMode: dispatch.deliveryMode,
        ...(dispatch.error ? { providerNote: dispatch.error } : {}),
        ...(input.templateName ? { templateName: input.templateName } : {}),
      },
      sentByUserId: actor.userId,
    },
  })

  await prisma.whatsAppConversation.update({
    where: { id: conv.id },
    data: {
      lastMessagePreview: message.content.slice(0, 140),
      lastMessageAt: new Date(),
    },
  })

  publishRealtimeEvent(actor.tenantId, "whatsapp.message", {
    conversationId: conv.id,
    messageId: message.id,
    direction: message.direction,
  })

  return {
    message,
    deliveryMode: dispatch.deliveryMode,
    providerNote: dispatch.error ?? null,
  }
}

export async function archiveConversation(
  actor: ActorContext,
  conversationId: string,
  archived: boolean
) {
  const conv = await prisma.whatsAppConversation.findFirst({
    where: { id: conversationId, tenantId: actor.tenantId },
  })
  if (!conv) throw new NotFoundError("Conversa não encontrada.")

  return prisma.whatsAppConversation.update({
    where: { id: conv.id },
    data: {
      status: archived ? ConversationStatus.ARCHIVED : ConversationStatus.OPEN,
    },
  })
}

// =============================================================================
// INBOUND WEBHOOK + E-CARDÁPIO CHATBOT STATE MACHINE
// =============================================================================

async function sendAutomatedBotReply(
  tenantId: string,
  conversation: { id: string; phone: string },
  text: string
) {
  const dispatch = await dispatchMetaMessage(tenantId, {
    toPhone: conversation.phone,
    messageType: MessageType.TEXT,
    content: text,
  })

  const botMsg = await prisma.whatsAppMessage.create({
    data: {
      tenantId,
      conversationId: conversation.id,
      providerMessageId: dispatch.providerMessageId,
      direction: MessageDirection.OUTBOUND,
      messageType: MessageType.TEXT,
      content: text,
      deliveryStatus: dispatch.deliveryStatus,
      metadataJson: {
        automated: true,
        deliveryMode: dispatch.deliveryMode,
      },
    },
  })

  await prisma.whatsAppConversation.update({
    where: { id: conversation.id },
    data: {
      lastMessagePreview: text.slice(0, 140),
      lastMessageAt: new Date(),
    },
  })

  publishRealtimeEvent(tenantId, "whatsapp.message", {
    conversationId: conversation.id,
    messageId: botMsg.id,
    direction: "OUTBOUND",
  })

  return botMsg
}

function normalizeIntent(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
}

export async function processInboundWhatsAppEvent(input: {
  tenantId: string
  externalMessageId: string
  fromPhone: string
  contactName?: string
  messageType?: MessageType
  text: string
  mediaUrl?: string | null
  mediaMimeType?: string | null
  mediaFilename?: string | null
}) {
  const normalizedPhone = normalizePhone(input.fromPhone)
  if (!normalizedPhone) {
    throw new ValidationError("Telefone do remetente inválido.")
  }

  // Deduplication by provider message ID
  const existingMsg = await prisma.whatsAppMessage.findUnique({
    where: {
      tenantId_providerMessageId: {
        tenantId: input.tenantId,
        providerMessageId: input.externalMessageId,
      },
    },
  })
  if (existingMsg) {
    return { deduplicated: true, messageId: existingMsg.id, botReplies: [] as string[] }
  }

  const store = await prisma.store.findFirst({
    where: { tenantId: input.tenantId, deletedAt: null },
    include: { menuSettings: true },
    orderBy: { createdAt: "asc" },
  })

  const customer = await upsertCustomerByPhone(input.tenantId, {
    name: input.contactName || "Cliente WhatsApp",
    phone: input.fromPhone,
  })

  const windowExpiresAt = new Date(Date.now() + 24 * 3600 * 1000)

  const conversation = await prisma.whatsAppConversation.upsert({
    where: {
      tenantId_phone: { tenantId: input.tenantId, phone: normalizedPhone },
    },
    update: {
      customerId: customer.id,
      customerName: customer.name,
      status: ConversationStatus.OPEN,
      unreadCount: { increment: 1 },
      lastMessagePreview: input.text.slice(0, 140),
      lastMessageAt: new Date(),
      serviceWindowExpiresAt: windowExpiresAt,
    },
    create: {
      tenantId: input.tenantId,
      storeId: store?.id ?? null,
      customerId: customer.id,
      waContactId: normalizedPhone,
      phone: normalizedPhone,
      customerName: customer.name,
      status: ConversationStatus.OPEN,
      unreadCount: 1,
      lastMessagePreview: input.text.slice(0, 140),
      lastMessageAt: new Date(),
      serviceWindowExpiresAt: windowExpiresAt,
    },
  })

  const inboundMessage = await prisma.whatsAppMessage.create({
    data: {
      tenantId: input.tenantId,
      conversationId: conversation.id,
      providerMessageId: input.externalMessageId,
      direction: MessageDirection.INBOUND,
      messageType: input.messageType ?? MessageType.TEXT,
      content: input.text,
      mediaUrl: input.mediaUrl ?? null,
      mediaMimeType: input.mediaMimeType ?? null,
      mediaFilename: input.mediaFilename ?? null,
      deliveryStatus: MessageDeliveryStatus.DELIVERED,
    },
  })

  publishRealtimeEvent(input.tenantId, "whatsapp.message", {
    conversationId: conversation.id,
    messageId: inboundMessage.id,
    direction: "INBOUND",
  })

  const botReplies: string[] = []
  const appUrl = getAppUrl()
  const menuSlug = store?.menuSettings?.slug
  const menuLink = menuSlug
    ? `${appUrl}/menu/${menuSlug}?conv=${conversation.id}`
    : null

  // 1. Check for E-Cardápio reference code (`PF-XXXXXX`)
  const refMatch = input.text.toUpperCase().match(/\bPF-[A-Z0-9]{6}\b/)
  if (refMatch) {
    const refCode = refMatch[0]
    const handoff = await prisma.cartHandoff.findUnique({
      where: { tokenHash: sha256(refCode) },
      include: { cart: { include: { items: { include: { modifiers: true } } } } },
    })

    if (!handoff || handoff.tenantId !== input.tenantId) {
      const reply = menuLink
        ? `Não encontramos uma sacola ativa com este código. Acesse nosso E-Cardápio para montar seu pedido: ${menuLink}`
        : "Não encontramos uma sacola ativa com este código. Por favor, verifique e tente novamente."
      await sendAutomatedBotReply(input.tenantId, conversation, reply)
      botReplies.push(reply)
      return { deduplicated: false, messageId: inboundMessage.id, botReplies }
    }

    if (handoff.status === HandoffStatus.CONSUMED && handoff.cart.orderId) {
      const existingOrder = await prisma.order.findUnique({
        where: { id: handoff.cart.orderId },
      })
      const reply = existingOrder
        ? `Este pedido já foi confirmado anteriormente! Seu número é ${existingOrder.code}.`
        : "Esta referência já foi utilizada em um pedido confirmado."
      await sendAutomatedBotReply(input.tenantId, conversation, reply)
      botReplies.push(reply)
      return { deduplicated: false, messageId: inboundMessage.id, botReplies }
    }

    if (handoff.expiresAt <= new Date() || handoff.cart.expiresAt <= new Date()) {
      await prisma.cartHandoff.update({
        where: { id: handoff.id },
        data: { status: HandoffStatus.EXPIRED },
      })
      const reply = menuLink
        ? `Seu link de finalização expirou. Volte ao cardápio e gere um novo encaminhamento: ${menuLink}`
        : "Seu link de finalização expirou. Volte ao cardápio e gere um novo encaminhamento."
      await sendAutomatedBotReply(input.tenantId, conversation, reply)
      botReplies.push(reply)
      return { deduplicated: false, messageId: inboundMessage.id, botReplies }
    }

    // Security check: if handoff was bound to a specific conversation, reject other senders!
    if (
      handoff.whatsappConversationId &&
      handoff.whatsappConversationId !== conversation.id
    ) {
      const reply =
        "Esta referência está vinculada a outro atendimento. Por segurança, acesse o cardápio novamente pelo seu WhatsApp."
      await sendAutomatedBotReply(input.tenantId, conversation, reply)
      botReplies.push(reply)
      return { deduplicated: false, messageId: inboundMessage.id, botReplies }
    }

    // Revalidate cart prices & availability against PostgreSQL!
    const validation = await validateCartOnServer(handoff.cartId)
    if (!validation.valid) {
      const unavailableList = validation.unavailableItems
        .map((u) => `• ${u.productName} (${u.reason})`)
        .join("\n")
      const reply = `Alguns itens da sua sacola ficaram indisponíveis:\n${unavailableList}\n\nPor favor, ajuste sua sacola no cardápio${menuLink ? `: ${menuLink}` : "."}`
      await sendAutomatedBotReply(input.tenantId, conversation, reply)
      botReplies.push(reply)
      return { deduplicated: false, messageId: inboundMessage.id, botReplies }
    }

    await prisma.$transaction([
      prisma.cartHandoff.update({
        where: { id: handoff.id },
        data: {
          status: HandoffStatus.RECEIVED,
          whatsappConversationId: conversation.id,
          inboundMessageId: inboundMessage.id,
        },
      }),
      prisma.cart.update({
        where: { id: handoff.cartId },
        data: {
          status: CartStatus.AWAITING_CONFIRMATION,
          conversationId: conversation.id,
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: customer.phone,
        },
      }),
      prisma.whatsAppConversation.update({
        where: { id: conversation.id },
        data: {
          botState: "AWAITING_CART_CONFIRMATION",
          activeCartId: handoff.cartId,
        },
      }),
    ])

    const lines = validation.cart.items.map((item) => {
      const mods =
        item.modifiers.length > 0
          ? ` (+ ${item.modifiers.map((m) => m.name).join(", ")})`
          : ""
      const variant = item.variantName ? ` [${item.variantName}]` : ""
      return `• ${item.quantity}x ${item.productName}${variant}${mods} — ${formatBRL(item.totalCents)}`
    })

    const priceNotice =
      validation.priceChanges.length > 0
        ? "\n⚠️ Atenção: alguns preços foram atualizados desde a montagem da sacola.\n"
        : ""

    const summary = [
      `Perfeito, ${customer.name}! Recebi sua sacola (${refCode}).`,
      priceNotice,
      ...lines,
      validation.cart.feesCents > 0
        ? `Taxa de entrega: ${formatBRL(validation.cart.feesCents)}`
        : "Retirada no local (sem taxa)",
      `Total: ${formatBRL(validation.cart.totalCents)}`,
      "",
      "Podemos confirmar seu pedido? Responda *Confirmar*, *Alterar* ou *Cancelar*.",
    ]
      .filter((l) => l !== "")
      .join("\n")

    await sendAutomatedBotReply(input.tenantId, conversation, summary)
    botReplies.push(summary)
    return { deduplicated: false, messageId: inboundMessage.id, botReplies }
  }

  // 2. If awaiting explicit cart confirmation
  const intent = normalizeIntent(input.text)
  if (
    conversation.botState === "AWAITING_CART_CONFIRMATION" &&
    conversation.activeCartId
  ) {
    const isConfirm = [
      "sim",
      "confirmo",
      "confirmar",
      "pode confirmar",
      "confirmar pedido",
      "ok confirmar",
    ].includes(intent)
    const isCancel = [
      "cancelar",
      "cancelar pedido",
      "nao quero mais",
      "nao",
      "desistir",
    ].includes(intent)
    const isEdit =
      intent.includes("alterar") ||
      intent.includes("mudar") ||
      intent.includes("tirar") ||
      intent.includes("adicionar")

    if (isConfirm) {
      try {
        const { order } = await confirmCartToOrder(conversation.activeCartId, {
          expectedTenantId: input.tenantId,
          senderPhone: normalizedPhone,
          conversationId: conversation.id,
          customerName: customer.name,
        })

        await prisma.whatsAppConversation.update({
          where: { id: conversation.id },
          data: { botState: "IDLE", activeCartId: null },
        })

        const reply = `Pedido confirmado com sucesso! 🎉\nSeu pedido é o ${order.code} (Total: ${formatBRL(order.totalCents)}).\nJá enviamos para nossa cozinha e vamos atualizar você por aqui.`
        await sendAutomatedBotReply(input.tenantId, conversation, reply)
        botReplies.push(reply)
        return { deduplicated: false, messageId: inboundMessage.id, botReplies, confirmedOrder: order }
      } catch (err) {
        const reason =
          err instanceof Error ? err.message : "Não foi possível confirmar sua sacola."
        const reply = `Não foi possível confirmar o pedido: ${reason} Você pode ajustar sua sacola pelo cardápio digital.`
        await sendAutomatedBotReply(input.tenantId, conversation, reply)
        botReplies.push(reply)
        return { deduplicated: false, messageId: inboundMessage.id, botReplies }
      }
    }

    if (isCancel) {
      await prisma.$transaction([
        prisma.cart.update({
          where: { id: conversation.activeCartId },
          data: { status: CartStatus.CANCELLED },
        }),
        prisma.whatsAppConversation.update({
          where: { id: conversation.id },
          data: { botState: "IDLE", activeCartId: null },
        }),
      ])
      const reply = "Tudo bem! Sua sacola foi cancelada. Quando quiser fazer um pedido, é só pedir nosso cardápio por aqui."
      await sendAutomatedBotReply(input.tenantId, conversation, reply)
      botReplies.push(reply)
      return { deduplicated: false, messageId: inboundMessage.id, botReplies }
    }

    if (isEdit) {
      await prisma.$transaction([
        prisma.cart.update({
          where: { id: conversation.activeCartId },
          data: { status: CartStatus.ACTIVE },
        }),
        prisma.whatsAppConversation.update({
          where: { id: conversation.id },
          data: { botState: "IDLE" },
        }),
      ])
      const editLink = menuLink
        ? `${menuLink}&cart=${conversation.activeCartId}`
        : "nosso cardápio digital"
      const reply = `Sem problemas! Você pode alterar sua sacola aqui e gerar uma nova referência: ${editLink}`
      await sendAutomatedBotReply(input.tenantId, conversation, reply)
      botReplies.push(reply)
      return { deduplicated: false, messageId: inboundMessage.id, botReplies }
    }

    // Ambiguous response — NEVER confirm implicitly!
    const clarify =
      "Não entendi se deseja prosseguir com o pedido. Por favor, responda *Confirmar* para finalizar, *Alterar* para modificar itens ou *Cancelar*."
    await sendAutomatedBotReply(input.tenantId, conversation, clarify)
    botReplies.push(clarify)
    return { deduplicated: false, messageId: inboundMessage.id, botReplies }
  }

  // 3. Menu request intent -> respond with exclusive E-Cardápio link!
  if (
    menuLink &&
    (intent.includes("cardapio") ||
      intent.includes("menu") ||
      intent.includes("fazer pedido") ||
      intent.includes("quero pedir"))
  ) {
    const reply = `Olá! 😃 Claro! Nosso E-Cardápio está disponível aqui. Escolha seus favoritos, personalize e monte sua sacola:\n${menuLink}`
    await sendAutomatedBotReply(input.tenantId, conversation, reply)
    botReplies.push(reply)
  }

  return { deduplicated: false, messageId: inboundMessage.id, botReplies }
}

/**
 * Parses and validates official Meta WhatsApp Cloud API Webhook POST payload.
 */
async function downloadMetaMediaToStorage(params: {
  tenantId: string
  mediaId: string
  mimeType: string
  apiVersion: string
  accessToken: string
}): Promise<string | null> {
  try {
    const metaRes = await fetch(
      `https://graph.facebook.com/${params.apiVersion}/${encodeURIComponent(params.mediaId)}`,
      {
        headers: { Authorization: `Bearer ${params.accessToken}` },
        signal: AbortSignal.timeout(10_000),
      }
    )
    if (!metaRes.ok) return null
    const metaInfo = (await metaRes.json()) as { url?: string; mime_type?: string }
    if (!metaInfo.url) return null

    const fileRes = await fetch(metaInfo.url, {
      headers: { Authorization: `Bearer ${params.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    })
    if (!fileRes.ok) return null
    const buf = Buffer.from(await fileRes.arrayBuffer())
    if (buf.length === 0 || buf.length > 5 * 1024 * 1024) return null

    const mime = metaInfo.mime_type || params.mimeType
    const extMap: Record<string, string> = {
      "image/jpeg": ".jpg",
      "image/png": ".png",
      "image/webp": ".webp",
      "application/pdf": ".pdf",
      "audio/ogg": ".ogg",
      "audio/mpeg": ".mp3",
      "audio/webm": ".webm",
    }
    const stored = await uploadTenantFile({
      tenantId: params.tenantId,
      buffer: buf,
      mimeType: mime,
      extension: extMap[mime] || ".bin",
      visibility: "private",
    })
    return stored.url
  } catch {
    return null
  }
}

export async function processMetaWebhookPayload(input: {
  rawBody: string
  signatureHeader: string | null
  payload: Record<string, unknown>
}) {
  const entries = (input.payload.entry as Array<Record<string, unknown>>) ?? []
  let processedMessages = 0
  let processedStatuses = 0

  // Load WhatsApp integrations ONCE instead of inside every nested loop
  const integrations = await prisma.integration.findMany({
    where: { type: IntegrationType.WHATSAPP_CLOUD },
  })

  for (const entry of entries) {
    const changes = (entry.changes as Array<Record<string, unknown>>) ?? []
    for (const change of changes) {
      const value = (change.value as Record<string, unknown>) ?? {}
      const metadata = (value.metadata as Record<string, string>) ?? {}
      const phoneNumberId = metadata.phone_number_id

      const matchedIntegration = integrations.find((i) => {
        const pub = i.publicConfigJson as Record<string, string>
        return pub?.phoneNumberId === phoneNumberId
      })

      const tenantId = matchedIntegration?.tenantId
      if (!tenantId) {
        logger.warn("Meta webhook phone_number_id did not match any tenant", {
          phoneNumberId,
        })
        continue
      }

      // Mandatory HMAC-SHA256 signature verification
      let appSecret = process.env.WHATSAPP_APP_SECRET || ""
      if (matchedIntegration.webhookSecretEncrypted) {
        try {
          appSecret = decryptSecret(matchedIntegration.webhookSecretEncrypted)
        } catch {
          // keep env fallback
        }
      }

      const validSig =
        Boolean(appSecret) &&
        Boolean(input.signatureHeader) &&
        verifyHmacSha256(input.rawBody, appSecret, input.signatureHeader || "")

      if (!validSig) {
        throw new ValidationError("Assinatura X-Hub-Signature-256 inválida.")
      }

      const { creds } = await loadWhatsAppCredentials(tenantId)

      // Delivery/Read status updates (prevent downgrade e.g. READ -> SENT)
      const statuses = (value.statuses as Array<Record<string, string>>) ?? []
      for (const st of statuses) {
        const statusMap: Record<string, MessageDeliveryStatus> = {
          sent: MessageDeliveryStatus.SENT,
          delivered: MessageDeliveryStatus.DELIVERED,
          read: MessageDeliveryStatus.READ,
          failed: MessageDeliveryStatus.FAILED,
        }
        const mapped = statusMap[st.status]
        if (mapped && st.id) {
          const allowedPrev: Record<MessageDeliveryStatus, MessageDeliveryStatus[]> = {
            [MessageDeliveryStatus.PENDING]: [],
            [MessageDeliveryStatus.SENT]: [MessageDeliveryStatus.PENDING],
            [MessageDeliveryStatus.DELIVERED]: [
              MessageDeliveryStatus.PENDING,
              MessageDeliveryStatus.SENT,
            ],
            [MessageDeliveryStatus.READ]: [
              MessageDeliveryStatus.PENDING,
              MessageDeliveryStatus.SENT,
              MessageDeliveryStatus.DELIVERED,
            ],
            [MessageDeliveryStatus.FAILED]: [
              MessageDeliveryStatus.PENDING,
              MessageDeliveryStatus.SENT,
            ],
          }
          await prisma.whatsAppMessage.updateMany({
            where: {
              tenantId,
              providerMessageId: st.id,
              deliveryStatus: { in: allowedPrev[mapped] },
            },
            data: { deliveryStatus: mapped },
          })
          processedStatuses += 1
        }
      }

      // Inbound messages (match contact by wa_id instead of always contacts[0])
      const contacts = (value.contacts as Array<{ wa_id?: string; profile?: { name?: string } }>) ?? []
      const contactByWaId = new Map(
        contacts.map((c) => [c.wa_id || "", c.profile?.name])
      )
      const messages = (value.messages as Array<Record<string, unknown>>) ?? []

      for (const msg of messages) {
        const msgId = String(msg.id || "")
        const from = String(msg.from || "")
        const contactName = contactByWaId.get(from) || contacts[0]?.profile?.name
        const typeStr = String(msg.type || "text").toLowerCase()
        let text = ""
        let messageType: MessageType = MessageType.TEXT
        let mediaUrl: string | null = null
        let mediaMimeType: string | null = null
        let mediaFilename: string | null = null

        if (typeStr === "text") {
          text = String((msg.text as Record<string, string>)?.body || "")
        } else if (typeStr === "interactive") {
          messageType = MessageType.INTERACTIVE
          const interactive = msg.interactive as Record<string, Record<string, string>>
          text =
            interactive?.button_reply?.title ||
            interactive?.list_reply?.title ||
            ""
        } else if (typeStr === "image") {
          messageType = MessageType.IMAGE
          const img = msg.image as Record<string, string>
          text = img?.caption || "[Imagem recebida]"
          mediaMimeType = img?.mime_type || "image/jpeg"
          if (img?.id && creds?.accessToken) {
            mediaUrl = await downloadMetaMediaToStorage({
              tenantId,
              mediaId: img.id,
              mimeType: mediaMimeType,
              apiVersion: creds.apiVersion,
              accessToken: creds.accessToken,
            })
          }
        } else if (typeStr === "document") {
          messageType = MessageType.DOCUMENT
          const doc = msg.document as Record<string, string>
          text = doc?.caption || doc?.filename || "[Documento recebido]"
          mediaFilename = doc?.filename || "documento"
          mediaMimeType = doc?.mime_type || "application/pdf"
          if (doc?.id && creds?.accessToken) {
            mediaUrl = await downloadMetaMediaToStorage({
              tenantId,
              mediaId: doc.id,
              mimeType: mediaMimeType,
              apiVersion: creds.apiVersion,
              accessToken: creds.accessToken,
            })
          }
        } else if (typeStr === "audio") {
          messageType = MessageType.AUDIO
          const audio = msg.audio as Record<string, string>
          text = "[Áudio recebido]"
          mediaMimeType = audio?.mime_type || "audio/ogg"
          if (audio?.id && creds?.accessToken) {
            mediaUrl = await downloadMetaMediaToStorage({
              tenantId,
              mediaId: audio.id,
              mimeType: mediaMimeType,
              apiVersion: creds.apiVersion,
              accessToken: creds.accessToken,
            })
          }
        }

        if (msgId && from) {
          await processInboundWhatsAppEvent({
            tenantId,
            externalMessageId: msgId,
            fromPhone: from,
            contactName,
            messageType,
            text,
            mediaUrl,
            mediaMimeType,
            mediaFilename,
          })
          processedMessages += 1
        }
      }
    }
  }

  return { processedMessages, processedStatuses }
}
