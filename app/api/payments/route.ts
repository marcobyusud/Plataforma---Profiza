import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { PaymentMethod, PaymentProvider, PaymentStatus } from "@prisma/client"
import {
  assertPermission,
  requirePermission,
  validateOriginForMutation,
} from "@/lib/auth/session"
import { createCharge, listPayments } from "@/lib/services/payments.service"
import { buildCsv, formatBRL } from "@/lib/utils/format"
import { handleApiError, ValidationError } from "@/lib/errors"

const VALID_STATUSES = new Set<string>(Object.values(PaymentStatus))
const VALID_METHODS = new Set<string>(Object.values(PaymentMethod))

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("payments:read", req)
    const sp = req.nextUrl.searchParams
    const statusParam = sp.get("status")
    const methodParam = sp.get("method")
    const format = sp.get("format")

    if (statusParam && statusParam !== "ALL" && !VALID_STATUSES.has(statusParam)) {
      throw new ValidationError("Filtro de status de pagamento inválido.")
    }
    if (methodParam && methodParam !== "ALL" && !VALID_METHODS.has(methodParam)) {
      throw new ValidationError("Filtro de método de pagamento inválido.")
    }

    const rawPage = Number.parseInt(sp.get("page") || "1", 10)
    const rawPageSize = Number.parseInt(sp.get("pageSize") || "25", 10)
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1
    const pageSize =
      Number.isFinite(rawPageSize) && rawPageSize > 0
        ? Math.min(format === "csv" ? 500 : 100, rawPageSize)
        : 25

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
      page: format === "csv" ? 1 : page,
      pageSize: format === "csv" ? 500 : pageSize,
    })

    if (format === "csv") {
      assertPermission(actor, "reports:export")
      const csv = buildCsv(
        [
          "Comprovante",
          "Pedido",
          "Cliente",
          "Provedor",
          "Método",
          "Status",
          "Valor Bruto",
          "Taxa",
          "Valor Líquido",
          "Estornado",
          "Criado em",
        ],
        data.items.map((p) => [
          p.receiptCode,
          p.orderCode,
          p.customerName,
          p.provider,
          p.method,
          p.status,
          formatBRL(p.amountCents),
          formatBRL(p.feeCents),
          formatBRL(p.netAmountCents),
          formatBRL(p.refundedCents),
          new Date(p.createdAt).toLocaleString("pt-BR"),
        ])
      )
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="profiza-pagamentos.csv"',
        },
      })
    }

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
