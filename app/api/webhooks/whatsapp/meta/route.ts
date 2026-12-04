import { NextResponse, type NextRequest } from "next/server"
import { processMetaWebhookPayload } from "@/lib/services/whatsapp.service"
import { decryptSecret, timingSafeStringEqual } from "@/lib/security/crypto"
import { extractRequestMeta } from "@/lib/auth/session"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { isPlaceholderSecret } from "@/lib/env"
import { handleApiError, ValidationError } from "@/lib/errors"
import { prisma } from "@/lib/prisma"
import { IntegrationType } from "@prisma/client"

export async function GET(req: NextRequest) {
  const meta = await extractRequestMeta(req)
  try {
    checkRateLimit(`webhook-meta-verify:${meta.ipAddress}`, 60, 60 * 1000)
  } catch {
    return new NextResponse("Too Many Requests", { status: 429 })
  }

  const sp = req.nextUrl.searchParams
  const mode = sp.get("hub.mode")
  const token = sp.get("hub.verify_token")
  const challenge = sp.get("hub.challenge")

  if (mode !== "subscribe" || !token || !challenge) {
    return new NextResponse("Forbidden", { status: 403 })
  }

  const envToken = process.env.WHATSAPP_VERIFY_TOKEN
  if (
    envToken &&
    !isPlaceholderSecret(envToken) &&
    timingSafeStringEqual(token, envToken)
  ) {
    return new NextResponse(challenge, { status: 200 })
  }

  // Also check tenant-configured encrypted verify tokens
  const integrations = await prisma.integration.findMany({
    where: { type: IntegrationType.WHATSAPP_CLOUD },
    select: { configEncrypted: true, publicConfigJson: true },
  })
  const matched = integrations.some((i) => {
    if (i.configEncrypted) {
      try {
        const cfg = JSON.parse(decryptSecret(i.configEncrypted)) as {
          verifyToken?: string
        }
        if (cfg.verifyToken && timingSafeStringEqual(token, cfg.verifyToken)) {
          return true
        }
      } catch {
        // ignore invalid/legacy encrypted payload
      }
    }
    const pub = i.publicConfigJson as Record<string, unknown>
    if (typeof pub?.verifyToken === "string" && timingSafeStringEqual(token, pub.verifyToken)) {
      return true
    }
    return false
  })

  if (matched) {
    return new NextResponse(challenge, { status: 200 })
  }

  return new NextResponse("Invalid verify token", { status: 403 })
}

export async function POST(req: NextRequest) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`webhook-meta:${meta.ipAddress}`, 240, 60 * 1000)

    const rawBody = await req.text()
    const signatureHeader = req.headers.get("x-hub-signature-256")
    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>
    } catch {
      throw new ValidationError("Payload JSON inválido no webhook WhatsApp.")
    }

    const result = await processMetaWebhookPayload({
      rawBody,
      signatureHeader,
      payload,
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    return handleApiError(error, "POST /api/webhooks/whatsapp/meta")
  }
}
