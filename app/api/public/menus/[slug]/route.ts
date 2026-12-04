import { NextResponse, type NextRequest } from "next/server"
import { getPublicMenuBySlug } from "@/lib/services/menu.service"
import { getCurrentActor, extractRequestMeta } from "@/lib/auth/session"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { handleApiError } from "@/lib/errors"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const meta = await extractRequestMeta(req)
    checkRateLimit(`public-menu:${meta.ipAddress}`, 120, 60 * 1000)

    const { slug } = await context.params
    const sp = req.nextUrl.searchParams
    const previewRequested = sp.get("preview") === "true"
    let previewActorTenantId: string | null = null
    let previewIsSuperAdmin = false
    if (previewRequested) {
      const actor = await getCurrentActor(req)
      if (actor) {
        previewActorTenantId = actor.tenantId
        previewIsSuperAdmin = actor.isSuperAdmin
      }
    }

    const data = await getPublicMenuBySlug(slug, {
      allowPreview: Boolean(previewActorTenantId || previewIsSuperAdmin),
      previewActorTenantId,
      previewIsSuperAdmin,
      sessionId: sp.get("sessionId") || undefined,
    })

    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/public/menus/[slug]")
  }
}
