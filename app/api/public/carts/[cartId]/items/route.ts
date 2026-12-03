import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { addItemToCart } from "@/lib/services/menu.service"
import { handleApiError } from "@/lib/errors"

const schema = z.object({
  sessionId: z.string().optional(),
  productId: z.string().min(1),
  variantId: z.string().nullable().optional(),
  quantity: z.number().int().min(1).max(50),
  modifierSelections: z
    .array(
      z.object({
        modifierId: z.string().min(1),
        quantity: z.number().int().min(1).max(10).optional(),
      })
    )
    .optional(),
  observations: z.string().max(300).nullable().optional(),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ cartId: string }> }
) {
  try {
    const { cartId } = await context.params
    const body = schema.parse(await req.json())
    const cart = await addItemToCart(cartId, body)
    return NextResponse.json({ cart }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/public/carts/[cartId]/items")
  }
}
