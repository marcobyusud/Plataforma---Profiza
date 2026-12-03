import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { configurePaymentIntegration } from "@/lib/services/payments.service"
import { handleApiError } from "@/lib/errors"

const schema = z.object({
  provider: z.enum(["MERCADO_PAGO", "PAGARME"]),
  accessToken: z.string().min(1, "Informe a chave secreta / access token do provedor."),
  publicKey: z.string().optional(),
  webhookSecret: z.string().optional(),
  sandbox: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("admin:integrations", req)
    const body = schema.parse(await req.json())
    const integration = await configurePaymentIntegration(actor, body)
    return NextResponse.json({ integration })
  } catch (error) {
    return handleApiError(error, "POST /api/admin/integrations/payments")
  }
}
