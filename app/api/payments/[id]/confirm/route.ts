import { NextResponse, type NextRequest } from "next/server"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { confirmManualPayment } from "@/lib/services/payments.service"
import { handleApiError } from "@/lib/errors"

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("payments:confirm", req)
    const { id } = await context.params
    const payment = await confirmManualPayment(actor, id)
    return NextResponse.json({ payment })
  } catch (error) {
    return handleApiError(error, "POST /api/payments/[id]/confirm")
  }
}
