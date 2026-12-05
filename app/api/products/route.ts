import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import { createProduct, listProducts } from "@/lib/services/catalog.service"
import { handleApiError } from "@/lib/errors"
import { mediaUrlSchema } from "@/lib/utils/media-validation"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("products:read", req)
    const sp = req.nextUrl.searchParams
    const data = await listProducts(actor.tenantId, {
      search: sp.get("search") || undefined,
      categoryId: sp.get("categoryId") || undefined,
      available:
        sp.get("available") === "true"
          ? true
          : sp.get("available") === "false"
            ? false
            : undefined,
      featured: sp.get("featured") === "true" ? true : undefined,
      lowStock: sp.get("lowStock") === "true" ? true : undefined,
      page: Number(sp.get("page") || 1),
      pageSize: Number(sp.get("pageSize") || 50),
    })
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/products")
  }
}

const createProductSchema = z.object({
  name: z.string().min(2).max(140),
  description: z.string().max(1000).nullable().optional(),
  categoryId: z.string().nullable().optional(),
  sku: z.string().max(60).nullable().optional(),
  imageUrl: mediaUrlSchema,
  emoji: z.string().max(12).optional(),
  priceCents: z.number().int().min(0),
  promoPriceCents: z.number().int().min(0).nullable().optional(),
  trackStock: z.boolean().optional(),
  stockQty: z.number().int().min(0).optional(),
  minStockQty: z.number().int().min(0).optional(),
  available: z.boolean().optional(),
  active: z.boolean().optional(),
  featured: z.boolean().optional(),
  channels: z.array(z.string()).optional(),
  displayOrder: z.number().int().optional(),
  prepTimeMinutes: z.number().int().min(1).max(240).optional(),
  variants: z
    .array(
      z.object({
        groupName: z.string().min(1).max(60),
        name: z.string().min(1).max(80),
        priceDeltaCents: z.number().int(),
        sku: z.string().max(60).optional(),
      })
    )
    .optional(),
  modifierGroupIds: z.array(z.string()).optional(),
  recipe: z
    .array(
      z.object({
        ingredientId: z.string().min(1),
        quantity: z.number().positive().max(100_000),
      })
    )
    .optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("products:write", req)
    const body = createProductSchema.parse(await req.json())
    const product = await createProduct(actor, body)
    return NextResponse.json({ product }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/products")
  }
}
