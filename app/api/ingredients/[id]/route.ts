import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { IngredientUnit } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  deleteIngredient,
  updateIngredient,
} from "@/lib/services/ingredients.service"
import { handleApiError } from "@/lib/errors"

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  sku: z.string().max(60).nullable().optional(),
  unit: z.nativeEnum(IngredientUnit).optional(),
  minStockQty: z.number().min(0).max(10_000_000).optional(),
  costPerUnit: z.number().min(0).max(1_000_000).optional(),
  active: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("products:write", req)
    const { id } = await context.params
    const body = patchSchema.parse(await req.json())
    const ingredient = await updateIngredient(actor, id, body)
    return NextResponse.json({ ingredient })
  } catch (error) {
    return handleApiError(error, "PATCH /api/ingredients/[id]")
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
    const res = await deleteIngredient(actor, id)
    return NextResponse.json(res)
  } catch (error) {
    return handleApiError(error, "DELETE /api/ingredients/[id]")
  }
}
