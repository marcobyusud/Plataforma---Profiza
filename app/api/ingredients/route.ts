import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { IngredientUnit } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  createIngredient,
  listIngredients,
} from "@/lib/services/ingredients.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("products:read", req)
    const sp = req.nextUrl.searchParams
    const data = await listIngredients(actor.tenantId, {
      search: sp.get("search") || undefined,
      lowStock: sp.get("lowStock") === "true" ? true : undefined,
    })
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/ingredients")
  }
}

const createSchema = z.object({
  name: z.string().min(2).max(120),
  sku: z.string().max(60).nullable().optional(),
  unit: z.nativeEnum(IngredientUnit).default(IngredientUnit.UN),
  stockQty: z.number().min(0).max(10_000_000).optional(),
  minStockQty: z.number().min(0).max(10_000_000).optional(),
  costPerUnit: z.number().min(0).max(1_000_000).optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("products:write", req)
    const body = createSchema.parse(await req.json())
    const ingredient = await createIngredient(actor, body)
    return NextResponse.json({ ingredient }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/ingredients")
  }
}
