import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import {
  getDefaultHomeRoute,
  requireAuth,
  validateOriginForMutation,
} from "@/lib/auth/session"
import { switchActiveTenant } from "@/lib/services/auth.service"
import { prisma } from "@/lib/prisma"
import { handleApiError } from "@/lib/errors"
import { OrderStatus } from "@prisma/client"

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuth(req)

    const [memberships, activeOrdersCount, unreadWhatsApp, unreadNotifications] =
      await Promise.all([
        actor.isSuperAdmin
          ? prisma.tenant.findMany({
              where: { status: { notIn: ["SUSPENDED", "CANCELLED"] } },
              select: { id: true, name: true, slug: true, plan: true },
              orderBy: { name: "asc" },
            })
          : prisma.tenantMember
              .findMany({
                where: {
                  userId: actor.userId,
                  active: true,
                  tenant: { status: { notIn: ["SUSPENDED", "CANCELLED"] } },
                },
                include: {
                  tenant: { select: { id: true, name: true, slug: true, plan: true } },
                },
              })
              .then((rows) => rows.map((r) => r.tenant)),
        prisma.order.count({
          where: {
            tenantId: actor.tenantId,
            deletedAt: null,
            status: {
              in: [
                OrderStatus.NEW,
                OrderStatus.AWAITING_CONFIRMATION,
                OrderStatus.CONFIRMED,
                OrderStatus.PREPARING,
                OrderStatus.READY,
              ],
            },
          },
        }),
        prisma.whatsAppConversation.aggregate({
          where: { tenantId: actor.tenantId, status: "OPEN" },
          _sum: { unreadCount: true },
        }),
        prisma.notification.count({
          where: {
            tenantId: actor.tenantId,
            readAt: null,
            OR: [{ userId: null }, { userId: actor.userId }],
          },
        }),
      ])

    return NextResponse.json({
      user: {
        id: actor.userId,
        name: actor.name,
        email: actor.email,
        isSuperAdmin: actor.isSuperAdmin,
        role: actor.role,
        tenantId: actor.tenantId,
        tenantName: actor.tenantName,
        tenantSlug: actor.tenantSlug,
        storeId: actor.storeId,
        permissions: Array.from(actor.permissions),
        defaultRoute: getDefaultHomeRoute(actor.permissions, actor.isSuperAdmin),
      },
      tenants: memberships,
      badges: {
        activeOrders: activeOrdersCount,
        unreadWhatsApp: unreadWhatsApp._sum.unreadCount ?? 0,
        unreadNotifications,
      },
    })
  } catch (error) {
    return handleApiError(error, "GET /api/auth/me")
  }
}

const switchTenantSchema = z.object({
  tenantId: z.string().min(1),
})

export async function PATCH(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requireAuth(req)
    const body = switchTenantSchema.parse(await req.json())
    const tenant = await switchActiveTenant(actor, body.tenantId)
    return NextResponse.json({ ok: true, tenant: { id: tenant.id, name: tenant.name } })
  } catch (error) {
    return handleApiError(error, "PATCH /api/auth/me")
  }
}
