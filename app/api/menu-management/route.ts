import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { MenuPublicationStatus } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  getMenuManagementDashboard,
  updateMenuSettings,
} from "@/lib/services/menu.service"
import { handleApiError } from "@/lib/errors"
import { mediaUrlSchema } from "@/lib/utils/media-validation"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("menu:read", req)
    const data = await getMenuManagementDashboard(actor.tenantId)
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/menu-management")
  }
}

const patchSchema = z.object({
  slug: z.string().min(3).max(64).optional(),
  title: z.string().min(2).max(120).optional(),
  description: z.string().max(500).nullable().optional(),
  logoUrl: mediaUrlSchema,
  bannerUrl: mediaUrlSchema,
  bannerText: z.string().max(180).nullable().optional(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  publicationStatus: z.nativeEnum(MenuPublicationStatus).optional(),
  openingHoursText: z.string().max(160).nullable().optional(),
  whatsappPhone: z.string().max(30).nullable().optional(),
  showCategories: z.boolean().optional(),
})

export async function PATCH(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("menu:manage", req)
    const body = patchSchema.parse(await req.json())
    const settings = await updateMenuSettings(actor, body)
    return NextResponse.json({ settings })
  } catch (error) {
    return handleApiError(error, "PATCH /api/menu-management")
  }
}
