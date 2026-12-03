import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { extractRequestMeta, setSessionCookie } from "@/lib/auth/session"
import { registerUser } from "@/lib/services/auth.service"
import { handleApiError } from "@/lib/errors"

const registerSchema = z.object({
  name: z.string().min(2, "Informe seu nome completo.").max(120),
  email: z.string().email("Informe um e-mail válido."),
  password: z.string().min(8, "A senha deve ter no mínimo 8 caracteres.").max(128),
  phone: z.string().max(30).optional(),
  companyName: z.string().min(2, "Informe o nome do estabelecimento.").max(120),
})

export async function POST(req: NextRequest) {
  try {
    const body = registerSchema.parse(await req.json())
    const meta = await extractRequestMeta(req)
    const result = await registerUser({
      ...body,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    })

    await setSessionCookie(result.rawToken, result.session.expiresAt)

    return NextResponse.json(
      {
        user: result.user,
        ...(result.verificationToken
          ? { devVerificationToken: result.verificationToken }
          : {}),
      },
      { status: 201 }
    )
  } catch (error) {
    return handleApiError(error, "POST /api/auth/register")
  }
}
