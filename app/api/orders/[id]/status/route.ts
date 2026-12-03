import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { OrderStatus } from "@prisma/client"
import {
  assertPermission,
  requireAuth,
  validateOriginForMutation,
} from "@/lib/auth/session"
import { transitionOrderStatus } from "@/lib/services/orders.service"
import { handleApiError } from "@/lib/errors"

const statusSchema = z.object({
  toStatus: z.nativeEnum(OrderStatus),
  reason: z.string().max(400).nullable().optional(),
  reopen: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requireAuth(req)
    const { id } = await context.params
    const body = statusSchema.parse(await req.json())

    if (body.toStatus === OrderStatus.CANCELLED) {
      assertPermission(actor, "orders:cancel")
    } else if (body.reopen) {
      assertPermission(actor, "orders:reopen")
    } else {
      assertPermission(actor, "orders:status")
    }

    const order = await transitionOrderStatus(actor, id, body)
    return NextResponse.json({ order })
  } catch (error) {
    return handleApiError(error, "PATCH /api/orders/[id]/status")
  }
}
