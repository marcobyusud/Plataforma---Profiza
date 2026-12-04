import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { createCombo, listCombos } from "@/lib/services/catalog.service"
import { handleApiError } from "@/lib/errors"
import { mediaUrlSchema } from "@/lib/utils/media-validation"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("products:read", req)
    const items = await listCombos(actor.tenantId)
    return NextResponse.json({ items })
  } catch (error) {
    return handleApiError(error, "GET /api/combos")
  }
}

const schema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).nullable().optional(),
  categoryId: z.string().nullable().optional(),
  imageUrl: mediaUrlSchema,
  priceCents: z.number().int().min(0),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().int().min(1).max(20),
        notes: z.string().max(200).optional(),
      })
    )
    .min(1),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("products:write", req)
    const body = schema.parse(await req.json())
    const combo = await createCombo(actor, body)
    return NextResponse.json({ combo }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/combos")
  }
}
