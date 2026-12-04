import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { createOrGetPublicCart } from "@/lib/services/menu.service"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { extractRequestMeta } from "@/lib/auth/session"
import { attachCartSessionCookie } from "@/lib/auth/cart-session"
import { handleApiError } from "@/lib/errors"

const schema = z.object({
  menuSlug: z.string().min(2).max(64),
  sessionId: z.string().min(6).max(120),
  conversationId: z.string().nullable().optional(),
})

export async function POST(req: NextRequest) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`public-cart:${meta.ipAddress}`, 60, 60 * 1000)
    const body = schema.parse(await req.json())
    const cart = await createOrGetPublicCart(body)
    const res = NextResponse.json({ cart }, { status: 201 })
    attachCartSessionCookie(res, cart.sessionId)
    return res
  } catch (error) {
    return handleApiError(error, "POST /api/public/carts")
  }
}
