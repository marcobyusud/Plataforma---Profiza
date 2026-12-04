import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  getTenantWorkspaceConfig,
  updateTenantSettings,
} from "@/lib/services/admin.service"
import { handleApiError } from "@/lib/errors"
import { mediaUrlSchema } from "@/lib/utils/media-validation"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("admin:settings", req)
    const data = await getTenantWorkspaceConfig(actor.tenantId)
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/admin/workspace")
  }
}

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  email: z.string().email().optional(),
  phone: z.string().max(30).nullable().optional(),
  documentCnpj: z.string().max(30).nullable().optional(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  logoUrl: mediaUrlSchema,
  settings: z.record(z.string(), z.unknown()).optional(),
})

export async function PATCH(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("admin:settings", req)
    const body = patchSchema.parse(await req.json())
    const tenant = await updateTenantSettings(actor, body)
    return NextResponse.json({ tenant })
  } catch (error) {
    return handleApiError(error, "PATCH /api/admin/workspace")
  }
}
