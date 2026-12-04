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
  phoneNumberId: z
    .string()
    .regex(/^\d{5,30}$/, "Phone Number ID da Meta deve conter apenas dígitos."),
  businessAccountId: z
    .string()
    .regex(/^\d{5,30}$/, "Business Account ID inválido.")
    .optional()
    .or(z.literal("")),
  accessToken: z.string().min(10, "Informe o Access Token da Meta Cloud API."),
  appSecret: z.string().optional(),
  verifyToken: z.string().optional(),
  apiVersion: z
    .string()
    .regex(/^v\d+\.\d+$/, "Versão da API deve seguir o formato v21.0")
    .optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("whatsapp:manage", req)
    const body = configSchema.parse(await req.json())
    const integration = await configureWhatsAppIntegration(actor, {
      ...body,
      businessAccountId: body.businessAccountId || undefined,
    })
    return NextResponse.json({
      id: integration.id,
      status: integration.status,
      publicConfig: integration.publicConfigJson,
    })
  } catch (error) {
    return handleApiError(error, "POST /api/whatsapp/config")
  }
}
