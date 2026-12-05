import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  adjustIngredientStock,
  listIngredientMovements,
} from "@/lib/services/ingredients.service"
import { handleApiError } from "@/lib/errors"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("products:read", req)
    const { id } = await context.params
    const data = await listIngredientMovements(
      actor.tenantId,
      id === "all" ? undefined : id
    )
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/ingredients/[id]/stock")
  }
}

const moveSchema = z.object({
  type: z.enum(["IN", "OUT", "ADJUSTMENT"]),
  quantity: z.number().min(0).max(10_000_000),
  reason: z.string().max(280).optional(),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("stock:manage", req)
    const { id } = await context.params
    const body = moveSchema.parse(await req.json())
    const result = await adjustIngredientStock(actor, id, body)
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/ingredients/[id]/stock")
  }
}
