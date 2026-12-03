import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { upsertStore } from "@/lib/services/admin.service"
import { handleApiError } from "@/lib/errors"

const schema = z.object({
  id: z.string().optional(),
  name: z.string().min(2).max(120),
  phone: z.string().max(30).nullable().optional(),
  whatsappNumber: z.string().max(30).nullable().optional(),
  email: z.string().email().nullable().optional().or(z.literal("")),
  address: z.record(z.string(), z.unknown()).optional(),
  openingHours: z.record(z.string(), z.unknown()).optional(),
  isOpen: z.boolean().optional(),
  deliveryEnabled: z.boolean().optional(),
  pickupEnabled: z.boolean().optional(),
  deliveryFeeCents: z.number().int().min(0).optional(),
  minOrderCents: z.number().int().min(0).optional(),
  onlineOrdersEnabled: z.boolean().optional(),
  lowStockAlerts: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("admin:stores", req)
    const body = schema.parse(await req.json())
    const store = await upsertStore(actor, {
      ...body,
      email: body.email || null,
    })
    return NextResponse.json({ store }, { status: body.id ? 200 : 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/admin/stores")
  }
}
