import { NextResponse, type NextRequest } from "next/server"
import { processPaymentWebhook } from "@/lib/services/payments.service"
import { extractRequestMeta } from "@/lib/auth/session"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { handleApiError, ValidationError } from "@/lib/errors"

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`webhook-pay:${meta.ipAddress}`, 120, 60 * 1000)

    const { provider } = await context.params
    const upper = provider.toUpperCase().replace("-", "_")
    if (upper !== "MERCADO_PAGO" && upper !== "PAGARME") {
      throw new ValidationError("Provedor de pagamento não suportado.")
    }

    const rawBody = await req.text()
    const signatureHeader =
      req.headers.get("x-signature") ||
      req.headers.get("x-hub-signature-256") ||
      req.headers.get("x-webhook-signature")
    const requestIdHeader = req.headers.get("x-request-id")

    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>
    } catch {
      throw new ValidationError("Corpo JSON inválido no webhook de pagamento.")
    }

    const result = await processPaymentWebhook({
      provider: upper,
      rawBody,
      signatureHeader,
      requestIdHeader,
      payload,
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    return handleApiError(error, "POST /api/webhooks/payments/[provider]")
  }
}
