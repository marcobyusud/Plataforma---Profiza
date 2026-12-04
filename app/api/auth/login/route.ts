import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import {
  extractRequestMeta,
  getDefaultHomeRoute,
  setSessionCookie,
  validateOriginForMutation,
} from "@/lib/auth/session"
import { loginUser } from "@/lib/services/auth.service"
import { resolveEffectivePermissions, type RoleKey } from "@/lib/services/rbac-definitions"
import { handleApiError } from "@/lib/errors"

const loginSchema = z.object({
  email: z.string().email("Informe um e-mail válido."),
  password: z.string().min(1, "Informe sua senha."),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const body = loginSchema.parse(await req.json())
    const meta = await extractRequestMeta(req)
    const result = await loginUser({
      email: body.email,
      password: body.password,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    })

    await setSessionCookie(result.rawToken, result.session.expiresAt)

    const perms = resolveEffectivePermissions(
      result.user.role as RoleKey,
      Boolean(result.user.isSuperAdmin)
    )
    const defaultRoute = getDefaultHomeRoute(perms, Boolean(result.user.isSuperAdmin))

    return NextResponse.json({ user: result.user, defaultRoute })
  } catch (error) {
    return handleApiError(error, "POST /api/auth/login")
  }
}
