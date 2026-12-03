import type { Prisma } from "@prisma/client"
import { prisma } from "../prisma"
import { logger } from "../logger"
import { publishRealtimeEvent } from "../realtime/event-bus"

export interface AuditInput {
  tenantId?: string | null
  actorUserId?: string | null
  actorEmail?: string | null
  action: string
  entityType: string
  entityId?: string | null
  ipAddress?: string | null
  metadata?: Record<string, unknown>
}

export async function recordAuditLog(input: AuditInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        tenantId: input.tenantId ?? null,
        actorUserId: input.actorUserId ?? null,
        actorEmail: input.actorEmail ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        ipAddress: input.ipAddress ?? null,
        metadataJson: (input.metadata ?? {}) as Prisma.InputJsonValue,
      },
    })
  } catch (error) {
    logger.warn("Failed to record audit log", {
      action: input.action,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export async function createNotification(input: {
  tenantId: string
  userId?: string | null
  type: string
  title: string
  body: string
  link?: string | null
}) {
  const notif = await prisma.notification.create({
    data: {
      tenantId: input.tenantId,
      userId: input.userId ?? null,
      type: input.type,
      title: input.title,
      body: input.body,
      link: input.link ?? null,
    },
  })

  publishRealtimeEvent(input.tenantId, "notification.created", {
    id: notif.id,
    type: notif.type,
    title: notif.title,
    body: notif.body,
    link: notif.link,
  })

  return notif
}
