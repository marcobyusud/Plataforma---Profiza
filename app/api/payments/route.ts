import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { PaymentMethod, PaymentProvider, PaymentStatus } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { createCharge, listPayments } from "@/lib/services/payments.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("payments:read", req)
    const sp = req.nextUrl.searchParams
    const statusParam = sp.get("status")
    const methodParam = sp.get("method")
    const data = await listPayments(actor.tenantId, {
      search: sp.get("search") || undefined,
      status:
        statusParam && statusParam !== "ALL"
          ? (statusParam as PaymentStatus)
          : "ALL",
      method:
        methodParam && methodParam !== "ALL"
          ? (methodParam as PaymentMethod)
          : "ALL",
      page: Number(sp.get("page") || 1),
      pageSize: Number(sp.get("pageSize") || 25),
    })
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/payments")
  }
}

const createSchema = z.object({
  orderId: z.string().min(1),
  method: z.nativeEnum(PaymentMethod),
  provider: z.nativeEnum(PaymentProvider).optional(),
  idempotencyKey: z.string().max(120).optional(),
  payerEmail: z.string().email().optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("payments:create", req)
    const body = createSchema.parse(await req.json())
    const headerIdem = req.headers.get("x-idempotency-key")
    const res = await createCharge(actor, {
      ...body,
      idempotencyKey: body.idempotencyKey || headerIdem || undefined,
    })
    return NextResponse.json(res, { status: res.deduplicated ? 200 : 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/payments")
  }
}
