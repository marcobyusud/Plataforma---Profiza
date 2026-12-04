import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { FulfillmentType, PaymentMethod } from "@prisma/client"
import {
  getPublicCart,
  updateCartCheckoutDetails,
} from "@/lib/services/menu.service"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { extractRequestMeta } from "@/lib/auth/session"
import { extractCartSessionId } from "@/lib/auth/cart-session"
import { handleApiError } from "@/lib/errors"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ cartId: string }> }
) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`public-cart-read:${meta.ipAddress}`, 120, 60 * 1000)
    const { cartId } = await context.params
    const sessionId = extractCartSessionId(req)
    const cart = await getPublicCart(cartId, sessionId, { requireSession: true })
    return NextResponse.json({ cart })
  } catch (error) {
    return handleApiError(error, "GET /api/public/carts/[cartId]")
  }
}

const patchSchema = z.object({
  sessionId: z.string().optional(),
  fulfillmentType: z.nativeEnum(FulfillmentType).optional(),
  deliveryAddress: z.record(z.string(), z.unknown()).nullable().optional(),
  customerName: z.string().max(120).nullable().optional(),
  customerPhone: z.string().max(30).nullable().optional(),
  paymentMethod: z.nativeEnum(PaymentMethod).optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ cartId: string }> }
) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`public-cart-write:${meta.ipAddress}`, 90, 60 * 1000)
    const { cartId } = await context.params
    const body = patchSchema.parse(await req.json())
    const sessionId = extractCartSessionId(req, body.sessionId)
    const cart = await updateCartCheckoutDetails(
      cartId,
      { ...body, sessionId: sessionId ?? undefined },
      { requireSession: true }
    )
    return NextResponse.json({ cart })
  } catch (error) {
    return handleApiError(error, "PATCH /api/public/carts/[cartId]")
  }
}
