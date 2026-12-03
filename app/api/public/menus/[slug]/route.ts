import { NextResponse, type NextRequest } from "next/server"
import { getPublicMenuBySlug } from "@/lib/services/menu.service"
import { getCurrentActor } from "@/lib/auth/session"
import { handleApiError } from "@/lib/errors"

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params
    const sp = req.nextUrl.searchParams
    const previewRequested = sp.get("preview") === "true"
    let allowPreview = false
    if (previewRequested) {
      const actor = await getCurrentActor(req)
      allowPreview = Boolean(actor)
    }

    const data = await getPublicMenuBySlug(slug, {
      allowPreview,
      sessionId: sp.get("sessionId") || undefined,
    })

    return NextResponse.json(data)
  } catch (error) {
    return handleApiError(error, "GET /api/public/menus/[slug]")
  }
}
