import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { PaymentMethod } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { payOrderDirectly } from "@/lib/services/payments.service"
import { getOrderById } from "@/lib/services/orders.service"
import { handleApiError } from "@/lib/errors"

const paySchema = z.object({
  method: z.nativeEnum(PaymentMethod),
  note: z.string().max(300).nullable().optional(),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("payments:confirm", req)
    const { id } = await context.params
    const body = paySchema.parse(await req.json())
    const payment = await payOrderDirectly(actor, id, body)
    const order = await getOrderById(actor.tenantId, id)
    return NextResponse.json({ payment, order })
  } catch (error) {
    return handleApiError(error, "POST /api/orders/[id]/pay")
  }
}
