import { NextResponse, type NextRequest } from "next/server"
import { requirePermission } from "@/lib/auth/session"
import { listAuditLogs } from "@/lib/services/admin.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("admin:audit", req)
    const sp = req.nextUrl.searchParams
    const items = await listAuditLogs(actor, {
      global: sp.get("global") === "true",
      limit: Number(sp.get("limit") || 60),
    })
    return NextResponse.json({ items })
  } catch (error) {
    return handleApiError(error, "GET /api/admin/audit")
  }
}
