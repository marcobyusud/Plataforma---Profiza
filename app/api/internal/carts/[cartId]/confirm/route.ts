import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import {
  assertPermission,
  getCurrentActor,
  validateOriginForMutation,
} from "@/lib/auth/session"
import { confirmCartToOrder } from "@/lib/services/menu.service"
import { timingSafeStringEqual } from "@/lib/security/crypto"
import { isPlaceholderSecret } from "@/lib/env"
import { AuthError, handleApiError } from "@/lib/errors"

const schema = z.object({
  senderPhone: z.string().nullable().optional(),
  conversationId: z.string().nullable().optional(),
  customerName: z.string().nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
})

/**
 * Internal-only cart confirmation endpoint (PRD 15.11).
 * Requires either a valid constant-time `x-internal-secret` header OR
 * an authenticated operator session with `orders:create` inside the cart's tenant.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ cartId: string }> }
) {
  try {
    const internalSecret = process.env.INTERNAL_API_SECRET
    const providedSecret = req.headers.get("x-internal-secret")
    const hasValidSecret = Boolean(
      internalSecret &&
        !isPlaceholderSecret(internalSecret) &&
        timingSafeStringEqual(providedSecret, internalSecret)
    )

    let actor = null
    if (!hasValidSecret) {
      validateOriginForMutation(req)
      actor = await getCurrentActor(req)
      if (!actor) {
        throw new AuthError("Acesso interno não autorizado.")
      }
      assertPermission(actor, "orders:create")
    }

    const { cartId } = await context.params
    const body = schema.parse(await req.json().catch(() => ({})))
    const result = await confirmCartToOrder(cartId, {
      ...body,
      expectedTenantId: actor && !actor.isSuperAdmin ? actor.tenantId : undefined,
      actorUserId: actor?.userId ?? null,
      actorName: actor?.name ?? "Chatbot WhatsApp",
    })

    return NextResponse.json(result, { status: result.deduplicated ? 200 : 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/internal/carts/[cartId]/confirm")
  }
}
