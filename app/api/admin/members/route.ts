import { NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import { RoleType } from "@prisma/client"
import { requirePermission, validateOriginForMutation } from "@/lib/auth/session"
import {
  inviteMember,
  updateMemberPermissions,
} from "@/lib/services/admin.service"
import { handleApiError } from "@/lib/errors"

const createSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(120).optional(),
  password: z.string().min(8).max(128).optional(),
  role: z.nativeEnum(RoleType),
  storeId: z.string().nullable().optional(),
})

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("admin:users", req)
    const body = createSchema.parse(await req.json())
    const result = await inviteMember(actor, body)
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    return handleApiError(error, "POST /api/admin/members")
  }
}

const patchSchema = z.object({
  memberId: z.string().min(1),
  role: z.nativeEnum(RoleType).optional(),
  active: z.boolean().optional(),
  storeId: z.string().nullable().optional(),
  customPermissions: z.array(z.string()).optional(),
  deniedPermissions: z.array(z.string()).optional(),
})

export async function PATCH(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requirePermission("admin:roles", req)
    const body = patchSchema.parse(await req.json())
    const { memberId, ...rest } = body
    const member = await updateMemberPermissions(actor, memberId, rest)
    return NextResponse.json({ member })
  } catch (error) {
    return handleApiError(error, "PATCH /api/admin/members")
  }
}
