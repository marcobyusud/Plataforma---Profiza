import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { removeCartItem, updateCartItem } from "@/lib/services/menu.service"
import { handleApiError } from "@/lib/errors"

const patchSchema = z.object({
  quantity: z.number().int().min(0).max(50).optional(),
  observations: z.string().max(300).nullable().optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ cartId: string; itemId: string }> }
) {
  try {
    const { cartId, itemId } = await context.params
    const body = patchSchema.parse(await req.json())
    const cart = await updateCartItem(cartId, itemId, body)
    return NextResponse.json({ cart })
  } catch (error) {
    return handleApiError(error, "PATCH /api/public/carts/[cartId]/items/[itemId]")
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ cartId: string; itemId: string }> }
) {
  try {
    const { cartId, itemId } = await context.params
    const cart = await removeCartItem(cartId, itemId)
    return NextResponse.json({ cart })
  } catch (error) {
    return handleApiError(error, "DELETE /api/public/carts/[cartId]/items/[itemId]")
  }
}
