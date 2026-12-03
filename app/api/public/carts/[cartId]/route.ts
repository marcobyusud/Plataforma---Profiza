import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { FulfillmentType, PaymentMethod } from "@prisma/client"
import {
  getPublicCart,
  updateCartCheckoutDetails,
} from "@/lib/services/menu.service"
import { handleApiError } from "@/lib/errors"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ cartId: string }> }
) {
  try {
    const { cartId } = await context.params
    const sessionId = req.nextUrl.searchParams.get("sessionId")
    const cart = await getPublicCart(cartId, sessionId)
    return NextResponse.json({ cart })
  } catch (error) {
    return handleApiError(error, "GET /api/public/carts/[cartId]")
  }
}

const patchSchema = z.object({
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
    const { cartId } = await context.params
    const body = patchSchema.parse(await req.json())
    const cart = await updateCartCheckoutDetails(cartId, body)
    return NextResponse.json({ cart })
  } catch (error) {
    return handleApiError(error, "PATCH /api/public/carts/[cartId]")
  }
}
