import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { verifyEmailToken } from "@/lib/services/auth.service"
import { handleApiError } from "@/lib/errors"

const schema = z.object({ token: z.string().min(10) })

export async function POST(req: NextRequest) {
  try {
    const body = schema.parse(await req.json())
    await verifyEmailToken(body.token)
    return NextResponse.json({ ok: true, message: "E-mail verificado com sucesso." })
  } catch (error) {
    return handleApiError(error, "POST /api/auth/verify-email")
  }
}
