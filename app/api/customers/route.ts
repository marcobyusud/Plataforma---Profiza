import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { CustomerSegment } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { createCustomer, listCustomers } from "@/lib/services/customers.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("customers:read", req)
    const sp = req.nextUrl.searchParams
    const seg = sp.get("segment")
    const data = await listCustomers(actor.tenantId, {
      search: sp.get("search") || undefined,
      segment: seg && seg !== "ALL" ? (seg as CustomerSegment) : "ALL",
      blocked:
        sp.get("blocked") === "true"
          ? true
          : sp.get("blocked") === "false"
            ? false
            : undefined,
      page: Number(sp.get("page") || 1),
      pageSize: Number(sp.get("pageSize") || 20),
    })
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/customers")
  }
}

const createSchema = z.object({
  name: z.string().min(2).max(120),
  phone: z.string().min(8).max(30),
  email: z.string().email().nullable().optional().or(z.literal("")),
  cpf: z.string().max(20).nullable().optional(),
  notes: z.string().max(1500).nullable().optional(),
  tags: z.array(z.string()).optional(),
  segment: z.nativeEnum(CustomerSegment).optional(),
  address: z
    .object({
      label: z.string().max(60).optional(),
      street: z.string().min(2).max(200),
      number: z.string().min(1).max(30),
      complement: z.string().max(120).optional(),
      neighborhood: z.string().min(2).max(120),
      city: z.string().min(2).max(120),
      state: z.string().min(2).max(4),
      zipCode: z.string().max(20).optional(),
      reference: z.string().max(200).optional(),
    })
    .optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("customers:write", req)
    const body = createSchema.parse(await req.json())
    const customer = await createCustomer(actor, {
      ...body,
      email: body.email || null,
    })
    return NextResponse.json({ customer }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/customers")
  }
}
