import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { MessageType } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  archiveConversation,
  getConversationDetail,
  sendConversationMessage,
} from "@/lib/services/whatsapp.service"
import { handleApiError } from "@/lib/errors"
import { mediaUrlSchema } from "@/lib/utils/media-validation"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("whatsapp:read", req)
    const { id } = await context.params
    const detail = await getConversationDetail(actor.tenantId, id)
    return NextResponse.json({ conversation: detail })
  } catch (error) {
    return handleApiError(error, "GET /api/whatsapp/conversations/[id]")
  }
}

const sendSchema = z.object({
  content: z.string().max(4000).default(""),
  messageType: z.nativeEnum(MessageType).optional(),
  mediaUrl: mediaUrlSchema,
  mediaMimeType: z.string().max(120).nullable().optional(),
  mediaFilename: z.string().max(200).nullable().optional(),
  templateName: z.string().max(120).nullable().optional(),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("whatsapp:send", req)
    const { id } = await context.params
    const body = sendSchema.parse(await req.json())
    const result = await sendConversationMessage(actor, id, body)
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/whatsapp/conversations/[id]")
  }
}

const archiveSchema = z.object({
  archived: z.boolean(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("whatsapp:send", req)
    const { id } = await context.params
    const body = archiveSchema.parse(await req.json())
    const conversation = await archiveConversation(actor, id, body.archived)
    return NextResponse.json({ conversation })
  } catch (error) {
    return handleApiError(error, "PATCH /api/whatsapp/conversations/[id]")
  }
}
