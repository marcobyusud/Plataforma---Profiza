import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { extractRequestMeta } from "@/lib/auth/session"
import { requestPasswordReset } from "@/lib/services/auth.service"
import { handleApiError } from "@/lib/errors"

const schema = z.object({
  email: z.string().email("Informe um e-mail válido."),
})

export async function POST(req: NextRequest) {
  try {
    const body = schema.parse(await req.json())
    const meta = await extractRequestMeta(req)
    const result = await requestPasswordReset(body.email, meta.ipAddress)
    return NextResponse.json({
      message:
        "Se existir uma conta com este e-mail, enviaremos as instruções de recuperação.",
      ...(result.devToken ? { devResetToken: result.devToken } : {}),
    })
  } catch (error) {
    return handleApiError(error, "POST /api/auth/forgot-password")
  }
}
