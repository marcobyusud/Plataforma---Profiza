import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { extractRequestMeta, validateOriginForMutation } from "@/lib/auth/session"
import { verifyEmailToken } from "@/lib/services/auth.service"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { handleApiError } from "@/lib/errors"

const schema = z.object({ token: z.string().min(10) })

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const meta = await extractRequestMeta(req)
    checkRateLimit(`verify-email:${meta.ipAddress}`, 15, 15 * 60 * 1000)
    const body = schema.parse(await req.json())
    await verifyEmailToken(body.token)
    return NextResponse.json({ ok: true, message: "E-mail verificado com sucesso." })
  } catch (error) {
    return handleApiError(error, "POST /api/auth/verify-email")
  }
}
