import { NextResponse, type NextRequest } from "next/server"
import {
  clearSessionCookie,
  getCurrentActor,
  validateOriginForMutation,
} from "@/lib/auth/session"
import { logoutSession } from "@/lib/services/auth.service"
import { handleApiError } from "@/lib/errors"

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await getCurrentActor(req)
    if (actor) {
      await logoutSession(actor.sessionId, actor)
    }
    await clearSessionCookie()
    return NextResponse.json({ ok: true })
  } catch (error) {
    return handleApiError(error, "POST /api/auth/logout")
  }
}
