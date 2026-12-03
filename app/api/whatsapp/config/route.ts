import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  configureWhatsAppIntegration,
  testWhatsAppConnection,
} from "@/lib/services/whatsapp.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("whatsapp:manage", req)
    const status = await testWhatsAppConnection(actor)
    return NextResponse.json(status)
  } catch (error) {
    return handleApiError(error, "GET /api/whatsapp/config")
  }
}

const configSchema = z.object({
  phoneNumberId: z.string().min(1, "Informe o Phone Number ID da Meta."),
  businessAccountId: z.string().optional(),
  accessToken: z.string().min(1, "Informe o Access Token da Meta Cloud API."),
  appSecret: z.string().optional(),
  verifyToken: z.string().optional(),
  apiVersion: z.string().optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("whatsapp:manage", req)
    const body = configSchema.parse(await req.json())
    const integration = await configureWhatsAppIntegration(actor, body)
    return NextResponse.json({
      id: integration.id,
      status: integration.status,
      publicConfig: integration.publicConfigJson,
    })
  } catch (error) {
    return handleApiError(error, "POST /api/whatsapp/config")
  }
}
