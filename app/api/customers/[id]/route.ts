import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { CustomerSegment } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  addCustomerAddress,
  getCustomerDetail,
  updateCustomer,
} from "@/lib/services/customers.service"
import { handleApiError } from "@/lib/errors"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("customers:read", req)
    const { id } = await context.params
    const customer = await getCustomerDetail(actor.tenantId, id)
    return NextResponse.json({ customer })
  } catch (error) {
    return handleApiError(error, "GET /api/customers/[id]")
  }
}

const patchSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  phone: z.string().min(8).max(30).optional(),
  email: z.string().email().nullable().optional().or(z.literal("")),
  cpf: z.string().max(20).nullable().optional(),
  notes: z.string().max(1500).nullable().optional(),
  tags: z.array(z.string()).optional(),
  segment: z.nativeEnum(CustomerSegment).optional(),
  isBlocked: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("customers:write", req)
    const { id } = await context.params
    const body = patchSchema.parse(await req.json())
    const customer = await updateCustomer(actor, id, {
      ...body,
      ...(body.email !== undefined ? { email: body.email || null } : {}),
    })
    return NextResponse.json({ customer })
  } catch (error) {
    return handleApiError(error, "PATCH /api/customers/[id]")
  }
}

const addressSchema = z.object({
  label: z.string().max(60).optional(),
  street: z.string().min(2).max(200),
  number: z.string().min(1).max(30),
  complement: z.string().max(120).optional(),
  neighborhood: z.string().min(2).max(120),
  city: z.string().min(2).max(120),
  state: z.string().min(2).max(4),
  zipCode: z.string().max(20).optional(),
  reference: z.string().max(200).optional(),
  isDefault: z.boolean().optional(),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("customers:write", req)
    const { id } = await context.params
    const body = addressSchema.parse(await req.json())
    const address = await addCustomerAddress(actor, id, body)
    return NextResponse.json({ address }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/customers/[id]")
  }
}
