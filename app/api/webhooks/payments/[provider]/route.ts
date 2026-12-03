import { NextResponse, type NextRequest } from "next/server"
import { processPaymentWebhook } from "@/lib/services/payments.service"
import { handleApiError, ValidationError } from "@/lib/errors"

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  try {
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
    const payload = JSON.parse(rawBody) as Record<string, unknown>

    const result = await processPaymentWebhook({
      provider: upper,
      rawBody,
      signatureHeader,
      payload,
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    return handleApiError(error, "POST /api/webhooks/payments/[provider]")
  }
}
