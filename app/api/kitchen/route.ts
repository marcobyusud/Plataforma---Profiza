import { NextResponse, type NextRequest } from "next/server"
import { requirePermission } from "@/lib/auth/session"
import { getKitchenQueue } from "@/lib/services/orders.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("kitchen:read", req)
    const queue = await getKitchenQueue(actor.tenantId)
    return NextResponse.json(queue)
  } catch (error) {
    return handleApiError(error, "GET /api/kitchen")
  }
}
