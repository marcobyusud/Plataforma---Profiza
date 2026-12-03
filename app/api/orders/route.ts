import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import {
  FulfillmentType,
  OrderOrigin,
  OrderStatus,
  PaymentMethod,
} from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { createOrder, listOrders } from "@/lib/services/orders.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("orders:read", req)
    const sp = req.nextUrl.searchParams
    const statusParam = sp.get("status")
    const originParam = sp.get("origin")

    const data = await listOrders(actor.tenantId, {
      search: sp.get("search") || undefined,
      status:
        statusParam && statusParam !== "ALL"
          ? (statusParam as OrderStatus)
          : "ALL",
      origin:
        originParam && originParam !== "ALL"
          ? (originParam as OrderOrigin)
          : "ALL",
      page: Number(sp.get("page") || 1),
      pageSize: Number(sp.get("pageSize") || 25),
    })

    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/orders")
  }
}

const createOrderSchema = z.object({
  storeId: z.string().nullable().optional(),
  customerId: z.string().nullable().optional(),
  customerName: z.string().min(1, "Informe o nome do cliente.").max(120),
  customerPhone: z.string().max(30).nullable().optional(),
  customerEmail: z.string().email().nullable().optional(),
  origin: z.nativeEnum(OrderOrigin).optional(),
  fulfillmentType: z.nativeEnum(FulfillmentType).optional(),
  deliveryAddress: z.record(z.string(), z.unknown()).nullable().optional(),
  paymentMethod: z.nativeEnum(PaymentMethod).optional(),
  deliveryFeeCents: z.number().int().min(0).optional(),
  discountCents: z.number().int().min(0).optional(),
  notes: z.string().max(1000).nullable().optional(),
  priority: z.number().int().min(0).max(10).optional(),
  idempotencyKey: z.string().max(120).nullable().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        variantId: z.string().nullable().optional(),
        quantity: z.number().int().min(1).max(99),
        modifierIds: z
          .array(
            z.object({
              modifierId: z.string().min(1),
              quantity: z.number().int().min(1).max(10).optional(),
            })
          )
          .optional(),
        observations: z.string().max(400).nullable().optional(),
      })
    )
    .min(1, "Adicione pelo menos um item ao pedido."),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("orders:create", req)
    const body = createOrderSchema.parse(await req.json())
    const headerIdem = req.headers.get("x-idempotency-key")
    const result = await createOrder(actor, {
      ...body,
      idempotencyKey: body.idempotencyKey || headerIdem || undefined,
    })

    return NextResponse.json(result, { status: result.deduplicated ? 200 : 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/orders")
  }
}
