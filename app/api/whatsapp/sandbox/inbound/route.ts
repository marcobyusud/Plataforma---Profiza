import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { processInboundWhatsAppEvent } from "@/lib/services/whatsapp.service"
import { generateToken } from "@/lib/security/crypto"
import { isProduction } from "@/lib/env"
import { ForbiddenError, handleApiError } from "@/lib/errors"

const schema = z.object({
  fromPhone: z.string().min(8).max(30),
  contactName: z.string().max(120).optional(),
  text: z.string().min(1).max(2000),
})

/**
 * Authenticated Sandbox/QA endpoint for testing the E-Cardápio -> WhatsApp chatbot flow
 * in development/staging. Disabled by default in production.
 */
export async function POST(req: NextRequest) {
  try {
    if (isProduction() && process.env.ALLOW_WHATSAPP_SANDBOX !== "true") {
      throw new ForbiddenError(
        "O simulador Sandbox WhatsApp está desabilitado em produção."
      )
    }
    validateOriginForMutation(req)
    const actor = await requirePermission("whatsapp:manage", req)
    const body = schema.parse(await req.json())
    const result = await processInboundWhatsAppEvent({
      tenantId: actor.tenantId,
      externalMessageId: `sandbox_${generateToken(8)}`,
      fromPhone: body.fromPhone,
      contactName: body.contactName || "Cliente Teste",
      text: body.text,
    })
    return NextResponse.json({ sandbox: true, ...result }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/whatsapp/sandbox/inbound")
  }
}
