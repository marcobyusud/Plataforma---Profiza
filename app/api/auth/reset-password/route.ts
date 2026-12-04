import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { extractRequestMeta, validateOriginForMutation } from "@/lib/auth/session"
import { resetPassword } from "@/lib/services/auth.service"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { handleApiError } from "@/lib/errors"

const schema = z.object({
  token: z.string().min(10, "Token inválido."),
  newPassword: z.string().min(8, "A senha deve ter no mínimo 8 caracteres.").max(128),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const meta = await extractRequestMeta(req)
    checkRateLimit(`reset-password:${meta.ipAddress}`, 10, 15 * 60 * 1000)
    const body = schema.parse(await req.json())
    await resetPassword({
      token: body.token,
      newPassword: body.newPassword,
      ipAddress: meta.ipAddress,
    })
    return NextResponse.json({
      ok: true,
      message: "Senha redefinida com sucesso. Faça login com a nova senha.",
    })
  } catch (error) {
    return handleApiError(error, "POST /api/auth/reset-password")
  }
}
