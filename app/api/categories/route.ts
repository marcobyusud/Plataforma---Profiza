import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { createCategory, listCategories } from "@/lib/services/catalog.service"
import { handleApiError } from "@/lib/errors"
import { mediaUrlSchema } from "@/lib/utils/media-validation"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("products:read", req)
    const items = await listCategories(actor.tenantId)
    return NextResponse.json({ items })
  } catch (error) {
    return handleApiError(error, "GET /api/categories")
  }
}

const schema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(500).nullable().optional(),
  imageUrl: mediaUrlSchema,
  displayOrder: z.number().int().optional(),
  active: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("products:write", req)
    const body = schema.parse(await req.json())
    const category = await createCategory(actor, body)
    return NextResponse.json({ category }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/categories")
  }
}
