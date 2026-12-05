import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { deleteProduct, updateProduct } from "@/lib/services/catalog.service"
import { handleApiError } from "@/lib/errors"
import { mediaUrlSchema } from "@/lib/utils/media-validation"

const updateSchema = z.object({
  name: z.string().min(2).max(140).optional(),
  description: z.string().max(1000).nullable().optional(),
  categoryId: z.string().nullable().optional(),
  sku: z.string().max(60).nullable().optional(),
  imageUrl: mediaUrlSchema,
  emoji: z.string().max(12).optional(),
  priceCents: z.number().int().min(0).optional(),
  promoPriceCents: z.number().int().min(0).nullable().optional(),
  trackStock: z.boolean().optional(),
  minStockQty: z.number().int().min(0).optional(),
  available: z.boolean().optional(),
  active: z.boolean().optional(),
  featured: z.boolean().optional(),
  channels: z.array(z.string()).optional(),
  displayOrder: z.number().int().optional(),
  prepTimeMinutes: z.number().int().min(1).max(240).optional(),
  variants: z
    .array(
      z.object({
        groupName: z.string().min(1).max(60),
        name: z.string().min(1).max(80),
        priceDeltaCents: z.number().int(),
        sku: z.string().max(60).optional(),
      })
    )
    .optional(),
  modifierGroupIds: z.array(z.string()).optional(),
  recipe: z
    .array(
      z.object({
        ingredientId: z.string().min(1),
        quantity: z.number().positive().max(100_000),
      })
    )
    .optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("products:write", req)
    const { id } = await context.params
    const body = updateSchema.parse(await req.json())
    const product = await updateProduct(actor, id, body)
    return NextResponse.json({ product })
  } catch (error) {
    return handleApiError(error, "PATCH /api/products/[id]")
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("products:delete", req)
    const { id } = await context.params
    const res = await deleteProduct(actor, id)
    return NextResponse.json(res)
  } catch (error) {
    return handleApiError(error, "DELETE /api/products/[id]")
  }
}
