import { NextResponse, type NextRequest } from "next/server"
import { assertPermission, requireAuth } from "@/lib/auth/session"
import {
  exportReportCsv,
  getAnalyticsReport,
  type ReportPreset,
} from "@/lib/services/reports.service"
import { handleApiError, ValidationError } from "@/lib/errors"

const ALLOWED_PRESETS = new Set<ReportPreset>([
  "today",
  "7d",
  "30d",
  "this_month",
  "last_month",
  "custom",
])

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuth(req)
    const sp = req.nextUrl.searchParams
    const format = sp.get("format")
    const scope = sp.get("scope")
    const rawPreset = sp.get("preset") || "30d"
    if (!ALLOWED_PRESETS.has(rawPreset as ReportPreset)) {
      throw new ValidationError("Período de relatório inválido.")
    }
    const preset = rawPreset as ReportPreset
    const from = sp.get("from")
    const to = sp.get("to")
    const storeId = sp.get("storeId") || undefined

    if (format === "csv") {
      assertPermission(actor, "reports:export")
      const csv = await exportReportCsv(actor.tenantId, {
        preset,
        from,
        to,
        storeId,
      })
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="profiza-relatorio-${preset}.csv"`,
        },
      })
    }

    if (scope === "dashboard") {
      assertPermission(actor, "dashboard:read")
    } else {
      assertPermission(actor, "reports:read")
    }

    const report = await getAnalyticsReport(actor.tenantId, {
      preset,
      from,
      to,
      storeId,
    })
    return NextResponse.json(report)
  } catch (error) {
    return handleApiError(error, "GET /api/reports")
  }
}
