import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import {
  extractRequestMeta,
  getDefaultHomeRoute,
  setSessionCookie,
  validateOriginForMutation,
} from "@/lib/auth/session"
import { acceptTeamInvitation, inspectTeamInvitation } from "@/lib/services/auth.service"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { handleApiError, ValidationError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`invite-inspect:${meta.ipAddress}`, 30, 15 * 60 * 1000)
    const token = req.nextUrl.searchParams.get("token")
    if (!token) throw new ValidationError("Token de convite obrigatório.")
    const invitation = await inspectTeamInvitation(token)
    return NextResponse.json({ invitation })
  } catch (error) {
    return handleApiError(error, "GET /api/auth/accept-invite")
  }
}

const acceptSchema = z.object({
  token: z.string().min(10),
  name: z.string().min(2).max(120).optional(),
  password: z.string().min(8).max(128).optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const meta = await extractRequestMeta(req)
    checkRateLimit(`invite-accept:${meta.ipAddress}`, 15, 15 * 60 * 1000)
    const body = acceptSchema.parse(await req.json())
    const result = await acceptTeamInvitation({
      ...body,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    })
    await setSessionCookie(result.rawToken, result.session.expiresAt)
    return NextResponse.json(
      {
        user: result.user,
        defaultRoute: getDefaultHomeRoute(result.permissions, result.user.isSuperAdmin),
      },
      { status: 201 }
    )
  } catch (error) {
    return handleApiError(error, "POST /api/auth/accept-invite")
  }
}
