import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { PaymentMethod } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { confirmManualPayment } from "@/lib/services/payments.service"
import { handleApiError } from "@/lib/errors"

const confirmSchema = z
  .object({
    method: z.nativeEnum(PaymentMethod).optional(),
    note: z.string().max(300).nullable().optional(),
  })
  .optional()

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("payments:confirm", req)
    const { id } = await context.params
    const rawText = await req.text()
    const body = rawText.trim()
      ? confirmSchema.parse(JSON.parse(rawText))
      : undefined
    const payment = await confirmManualPayment(actor, id, body)
    return NextResponse.json({ payment })
  } catch (error) {
    return handleApiError(error, "POST /api/payments/[id]/confirm")
  }
}
