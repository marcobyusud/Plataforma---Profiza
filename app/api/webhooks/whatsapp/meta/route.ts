import { NextResponse, type NextRequest } from "next/server"
import { processMetaWebhookPayload } from "@/lib/services/whatsapp.service"
import { handleApiError } from "@/lib/errors"
import { prisma } from "@/lib/prisma"
import { IntegrationType } from "@prisma/client"

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const mode = sp.get("hub.mode")
  const token = sp.get("hub.verify_token")
  const challenge = sp.get("hub.challenge")

  if (mode !== "subscribe" || !token || !challenge) {
    return new NextResponse("Forbidden", { status: 403 })
  }

  const envToken = process.env.WHATSAPP_VERIFY_TOKEN
  if (envToken && token === envToken) {
    return new NextResponse(challenge, { status: 200 })
  }

  // Also check tenant-configured verify tokens
  const integrations = await prisma.integration.findMany({
    where: { type: IntegrationType.WHATSAPP_CLOUD },
  })
  const matched = integrations.some((i) => {
    const pub = i.publicConfigJson as Record<string, unknown>
    return pub?.verifyToken === token
  })

  if (matched) {
    return new NextResponse(challenge, { status: 200 })
  }

  return new NextResponse("Invalid verify token", { status: 403 })
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text()
    const signatureHeader = req.headers.get("x-hub-signature-256")
    const payload = JSON.parse(rawBody) as Record<string, unknown>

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
