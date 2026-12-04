import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requireAuth, validateOriginForMutation } from "@/lib/auth/session"
import {
  listUserSessions,
  revokeOtherSessions,
  revokeUserSession,
} from "@/lib/services/auth.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuth(req)
    const sessions = await listUserSessions(actor.userId)
    return NextResponse.json({
      currentSessionId: actor.sessionId,
      sessions: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === actor.sessionId,
      })),
    })
  } catch (error) {
    return handleApiError(error, "GET /api/auth/sessions")
  }
}

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requireAuth(req)
    const result = await revokeOtherSessions(actor.userId, actor.sessionId)
    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    return handleApiError(error, "POST /api/auth/sessions")
  }
}

const revokeSchema = z.object({ sessionId: z.string().min(1) })

export async function DELETE(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requireAuth(req)
    const body = revokeSchema.parse(await req.json())
    await revokeUserSession(actor.userId, body.sessionId)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return handleApiError(error, "DELETE /api/auth/sessions")
  }
}
