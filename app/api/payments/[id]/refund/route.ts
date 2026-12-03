import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { refundPayment } from "@/lib/services/payments.service"
import { handleApiError } from "@/lib/errors"

const schema = z.object({
  amountCents: z.number().int().positive().optional(),
  reason: z.string().min(3, "Informe o motivo do estorno.").max(400),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("payments:refund", req)
    const { id } = await context.params
    const body = schema.parse(await req.json())
    const result = await refundPayment(actor, id, body)
    return NextResponse.json(result)
  } catch (error) {
    return handleApiError(error, "POST /api/payments/[id]/refund")
  }
}
