import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { getCurrentActor } from "@/lib/auth/session"
import { confirmCartToOrder } from "@/lib/services/menu.service"
import { AuthError, handleApiError } from "@/lib/errors"

const schema = z.object({
  senderPhone: z.string().nullable().optional(),
  conversationId: z.string().nullable().optional(),
  customerName: z.string().nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
})

/**
 * Internal-only cart confirmation endpoint (PRD 15.11).
 * Inaccessible to anonymous public callers; requires either a valid
 * `x-internal-secret` header OR an authenticated operator session.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ cartId: string }> }
) {
  try {
    const internalSecret = process.env.INTERNAL_API_SECRET
    const providedSecret = req.headers.get("x-internal-secret")
    const hasValidSecret = Boolean(internalSecret && providedSecret === internalSecret)

    const actor = hasValidSecret ? null : await getCurrentActor(req)
    if (!hasValidSecret && !actor) {
      throw new AuthError("Acesso interno não autorizado.")
    }

    const { cartId } = await context.params
    const body = schema.parse(await req.json().catch(() => ({})))
    const result = await confirmCartToOrder(cartId, {
      ...body,
      actorUserId: actor?.userId ?? null,
      actorName: actor?.name ?? "Chatbot WhatsApp",
    })

    return NextResponse.json(result, { status: result.deduplicated ? 200 : 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/internal/carts/[cartId]/confirm")
  }
}
