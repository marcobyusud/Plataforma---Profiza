import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  createModifierGroup,
  listModifierGroups,
} from "@/lib/services/catalog.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("products:read", req)
    const items = await listModifierGroups(actor.tenantId)
    return NextResponse.json({ items })
  } catch (error) {
    return handleApiError(error, "GET /api/modifiers")
  }
}

const schema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(300).nullable().optional(),
  minSelection: z.number().int().min(0).optional(),
  maxSelection: z.number().int().min(1).optional(),
  required: z.boolean().optional(),
  modifiers: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        priceDeltaCents: z.number().int().min(0),
        maxQuantity: z.number().int().min(1).max(10).optional(),
      })
    )
    .min(1),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("products:write", req)
    const body = schema.parse(await req.json())
    const group = await createModifierGroup(actor, body)
    return NextResponse.json({ group }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/modifiers")
  }
}
