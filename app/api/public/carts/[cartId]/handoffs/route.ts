import { NextResponse, type NextRequest } from "next/server"
import { createCartHandoff } from "@/lib/services/menu.service"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { extractRequestMeta } from "@/lib/auth/session"
import { extractCartSessionId } from "@/lib/auth/cart-session"
import { handleApiError } from "@/lib/errors"

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ cartId: string }> }
) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`handoff:${meta.ipAddress}`, 20, 60 * 1000)
    const { cartId } = await context.params
    const sessionId = extractCartSessionId(req)
    const handoff = await createCartHandoff(cartId, {
      sessionId,
      requireSession: true,
    })
    return NextResponse.json({ handoff }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/public/carts/[cartId]/handoffs")
  }
}
