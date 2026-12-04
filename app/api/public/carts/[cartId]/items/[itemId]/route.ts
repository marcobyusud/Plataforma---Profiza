import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { removeCartItem, updateCartItem } from "@/lib/services/menu.service"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { extractRequestMeta } from "@/lib/auth/session"
import { extractCartSessionId } from "@/lib/auth/cart-session"
import { handleApiError } from "@/lib/errors"

const patchSchema = z.object({
  sessionId: z.string().optional(),
  quantity: z.number().int().min(0).max(50).optional(),
  observations: z.string().max(300).nullable().optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ cartId: string; itemId: string }> }
) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`public-cart-write:${meta.ipAddress}`, 90, 60 * 1000)
    const { cartId, itemId } = await context.params
    const body = patchSchema.parse(await req.json())
    const sessionId = extractCartSessionId(req, body.sessionId)
    const cart = await updateCartItem(cartId, itemId, body, {
      sessionId,
      requireSession: true,
    })
    return NextResponse.json({ cart })
  } catch (error) {
    return handleApiError(error, "PATCH /api/public/carts/[cartId]/items/[itemId]")
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ cartId: string; itemId: string }> }
) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`public-cart-write:${meta.ipAddress}`, 90, 60 * 1000)
    const { cartId, itemId } = await context.params
    const sessionId = extractCartSessionId(req)
    const cart = await removeCartItem(cartId, itemId, {
      sessionId,
      requireSession: true,
    })
    return NextResponse.json({ cart })
  } catch (error) {
    return handleApiError(error, "DELETE /api/public/carts/[cartId]/items/[itemId]")
  }
}
