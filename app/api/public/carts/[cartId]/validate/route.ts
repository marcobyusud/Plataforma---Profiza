import { NextResponse, type NextRequest } from "next/server"
import { validateCartOnServer } from "@/lib/services/menu.service"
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
    checkRateLimit(`public-cart-validate:${meta.ipAddress}`, 60, 60 * 1000)
    const { cartId } = await context.params
    const sessionId = extractCartSessionId(req)
    const validation = await validateCartOnServer(cartId, {
      sessionId,
      requireSession: true,
    })
    return NextResponse.json(validation)
  } catch (error) {
    return handleApiError(error, "POST /api/public/carts/[cartId]/validate")
  }
}
