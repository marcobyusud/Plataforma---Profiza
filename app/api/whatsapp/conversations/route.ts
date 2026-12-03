import { NextResponse, type NextRequest } from "next/server"
import { ConversationStatus } from "@prisma/client"
import { requirePermission } from "@/lib/auth/session"
import { listConversations } from "@/lib/services/whatsapp.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission("whatsapp:read", req)
    const sp = req.nextUrl.searchParams
    const st = sp.get("status")
    const data = await listConversations(actor.tenantId, {
      search: sp.get("search") || undefined,
      status:
        st === "ARCHIVED"
          ? ConversationStatus.ARCHIVED
          : st === "ALL"
            ? "ALL"
            : ConversationStatus.OPEN,
    })
    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/whatsapp/conversations")
  }
}
