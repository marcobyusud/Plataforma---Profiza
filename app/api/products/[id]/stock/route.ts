import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { StockMovementType } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  adjustProductStock,
  listStockMovements,
} from "@/lib/services/catalog.service"
import { handleApiError } from "@/lib/errors"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("products:read", req)
    const { id } = await context.params
    const items = await listStockMovements(
      actor.tenantId,
      id === "all" ? undefined : id
    )
    return NextResponse.json({ items })
  } catch (error) {
    return handleApiError(error, "GET /api/products/[id]/stock")
  }
}

const stockSchema = z.object({
  type: z.nativeEnum(StockMovementType),
  quantity: z.number().int(),
  reason: z.string().min(2).max(300),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("stock:manage", req)
    const { id } = await context.params
    const body = stockSchema.parse(await req.json())
    const result = await adjustProductStock(actor, id, body)
    return NextResponse.json(result)
  } catch (error) {
    return handleApiError(error, "POST /api/products/[id]/stock")
  }
}
