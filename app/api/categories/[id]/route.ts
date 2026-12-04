import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { deleteCategory, updateCategory } from "@/lib/services/catalog.service"
import { handleApiError } from "@/lib/errors"
import { mediaUrlSchema } from "@/lib/utils/media-validation"

const schema = z.object({
  name: z.string().min(2).max(100).optional(),
  description: z.string().max(500).nullable().optional(),
  imageUrl: mediaUrlSchema,
  displayOrder: z.number().int().optional(),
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
    const body = schema.parse(await req.json())
    const category = await updateCategory(actor, id, body)
    return NextResponse.json({ category })
  } catch (error) {
    return handleApiError(error, "PATCH /api/categories/[id]")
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
    const res = await deleteCategory(actor, id)
    return NextResponse.json(res)
  } catch (error) {
    return handleApiError(error, "DELETE /api/categories/[id]")
  }
}
