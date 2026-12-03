import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requireAuth, validateOriginForMutation } from "@/lib/auth/session"
import {
  listNotifications,
  markNotificationsRead,
} from "@/lib/services/admin.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuth(req)
    const data = await listNotifications(actor)
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/notifications")
  }
}

const patchSchema = z.object({
  notificationId: z.string().optional(),
})

export async function PATCH(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requireAuth(req)
    const body = patchSchema.parse(await req.json().catch(() => ({})))
    const res = await markNotificationsRead(actor, body.notificationId)
    return NextResponse.json(res)
  } catch (error) {
    return handleApiError(error, "PATCH /api/notifications")
  }
}
