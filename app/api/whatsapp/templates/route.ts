import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { prisma } from "@/lib/prisma"
import { sanitizeText } from "@/lib/utils/format"
import { ConflictError, handleApiError, NotFoundError } from "@/lib/errors"

const createTemplateSchema = z.object({
  name: z
    .string()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9_]+$/, "Nome do template deve usar apenas letras minúsculas, números e _."),
  language: z.string().min(2).max(16).default("pt_BR"),
  category: z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]).default("UTILITY"),
  bodyText: z.string().min(4).max(1024).optional(),
  body: z.string().min(4).max(1024).optional(),
})

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("whatsapp:read", req)
    const templates = await prisma.whatsAppTemplate.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: { name: "asc" },
    })
    return NextResponse.json({ items: templates })
  } catch (error) {
    return handleApiError(error, "GET /api/whatsapp/templates")
  }
}

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("whatsapp:manage", req)
    const body = createTemplateSchema.parse(await req.json())

    const exists = await prisma.whatsAppTemplate.findFirst({
      where: { tenantId: actor.tenantId, name: body.name, language: body.language },
    })
    if (exists) {
      throw new ConflictError("Já existe um template com este nome e idioma.")
    }

    const rawBody = body.bodyText || body.body
    if (!rawBody) {
      throw new ConflictError("Texto do template é obrigatório.")
    }

    const template = await prisma.whatsAppTemplate.create({
      data: {
        tenantId: actor.tenantId,
        name: body.name,
        language: body.language,
        category: body.category,
        bodyText: sanitizeText(rawBody, 1024),
        status: "APPROVED",
      },
    })
    return NextResponse.json({ template }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/whatsapp/templates")
  }
}

const deleteSchema = z.object({ id: z.string().min(1) })

export async function DELETE(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("whatsapp:manage", req)
    const body = deleteSchema.parse(await req.json())
    const existing = await prisma.whatsAppTemplate.findFirst({
      where: { id: body.id, tenantId: actor.tenantId },
    })
    if (!existing) throw new NotFoundError("Template não encontrado.")
    await prisma.whatsAppTemplate.delete({ where: { id: existing.id } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    return handleApiError(error, "DELETE /api/whatsapp/templates")
  }
}
