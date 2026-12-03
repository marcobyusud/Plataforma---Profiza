import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { extractRequestMeta, setSessionCookie } from "@/lib/auth/session"
import { loginUser } from "@/lib/services/auth.service"
import { handleApiError } from "@/lib/errors"

const loginSchema = z.object({
  email: z.string().email("Informe um e-mail válido."),
  password: z.string().min(1, "Informe sua senha."),
})

export async function POST(req: NextRequest) {
  try {
    const body = loginSchema.parse(await req.json())
    const meta = await extractRequestMeta(req)
    const result = await loginUser({
      email: body.email,
      password: body.password,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    })

    await setSessionCookie(result.rawToken, result.session.expiresAt)

    return NextResponse.json({ user: result.user })
  } catch (error) {
    return handleApiError(error, "POST /api/auth/login")
  }
}
