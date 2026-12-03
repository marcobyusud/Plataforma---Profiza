import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  anonymizeCustomerLgpd,
  exportCustomerDataLgpd,
} from "@/lib/services/customers.service"
import { handleApiError } from "@/lib/errors"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePermission("customers:lgpd", req)
    const { id } = await context.params
    const data = await exportCustomerDataLgpd(actor, id)
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/customers/[id]/lgpd")
  }
}

const schema = z.object({
  reason: z.string().min(3).max(300).optional(),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("customers:lgpd", req)
    const { id } = await context.params
    const body = schema.parse(await req.json().catch(() => ({})))
    const res = await anonymizeCustomerLgpd(actor, id, body.reason)
    return NextResponse.json(res)
  } catch (error) {
    return handleApiError(error, "POST /api/customers/[id]/lgpd")
  }
}
