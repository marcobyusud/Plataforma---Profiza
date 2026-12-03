import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { SubscriptionStatus, TenantPlan, TenantStatus } from "@prisma/client"
import { requireSuperAdmin, validateOriginForMutation } from "@/lib/auth/session"
import {
  createTenantBySuperAdmin,
  listAllTenantsForSuperAdmin,
  updateTenantPlanOrStatus,
} from "@/lib/services/admin.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin(req)
    const items = await listAllTenantsForSuperAdmin()
    return NextResponse.json({ items })
  } catch (error) {
    return handleApiError(error, "GET /api/admin/tenants")
  }
}

const createSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().max(30).optional(),
  documentCnpj: z.string().max(30).optional(),
  plan: z.nativeEnum(TenantPlan).optional(),
  ownerName: z.string().min(2).max(120).optional(),
  ownerPassword: z.string().min(8).max(128).optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requireSuperAdmin(req)
    const body = createSchema.parse(await req.json())
    const tenant = await createTenantBySuperAdmin(actor, body)
    return NextResponse.json({ tenant }, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/admin/tenants")
  }
}

const patchSchema = z.object({
  tenantId: z.string().min(1),
  status: z.nativeEnum(TenantStatus).optional(),
  plan: z.nativeEnum(TenantPlan).optional(),
  subscriptionStatus: z.nativeEnum(SubscriptionStatus).optional(),
})

export async function PATCH(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requireSuperAdmin(req)
    const body = patchSchema.parse(await req.json())
    const { tenantId, ...rest } = body
    const tenant = await updateTenantPlanOrStatus(actor, tenantId, rest)
    return NextResponse.json({ tenant })
  } catch (error) {
    return handleApiError(error, "PATCH /api/admin/tenants")
  }
}
