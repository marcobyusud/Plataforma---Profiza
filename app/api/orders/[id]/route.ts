import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { PaymentMethod } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  deleteOrder,
  getOrderById,
  updateOrderDetails,
} from "@/lib/services/orders.service"
import { handleApiError } from "@/lib/errors"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("orders:read", req)
    const { id } = await context.params
    const order = await getOrderById(actor.tenantId, id)
    return NextResponse.json({ order })
  } catch (error) {
    return handleApiError(error, "GET /api/orders/[id]")
  }
}

const patchSchema = z.object({
  notes: z.string().max(1000).nullable().optional(),
  priority: z.number().int().min(0).max(10).optional(),
  deliveryAddress: z.record(z.string(), z.unknown()).nullable().optional(),
  paymentMethod: z.nativeEnum(PaymentMethod).optional(),
  deliveryFeeCents: z.number().int().min(0).optional(),
  discountCents: z.number().int().min(0).optional(),
  assignedUserId: z.string().nullable().optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("orders:update", req)
    const { id } = await context.params
    const body = patchSchema.parse(await req.json())
    const order = await updateOrderDetails(actor, id, body)
    return NextResponse.json({ order })
  } catch (error) {
    return handleApiError(error, "PATCH /api/orders/[id]")
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("orders:delete", req)
    const { id } = await context.params
    const res = await deleteOrder(actor, id)
    return NextResponse.json(res)
  } catch (error) {
    return handleApiError(error, "DELETE /api/orders/[id]")
  }
}
