import { NextResponse, type NextRequest } from "next/server"
import { assertPermission, requireAuth } from "@/lib/auth/session"
import {
  exportReportCsv,
  getAnalyticsReport,
  type ReportPreset,
} from "@/lib/services/reports.service"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuth(req)
    const sp = req.nextUrl.searchParams
    const format = sp.get("format")
    const preset = (sp.get("preset") as ReportPreset) || "30d"
    const from = sp.get("from")
    const to = sp.get("to")

    if (format === "csv") {
      assertPermission(actor, "reports:export")
      const csv = await exportReportCsv(actor.tenantId, { preset, from, to })
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="profiza-relatorio-${preset}.csv"`,
        },
      })
    }

    assertPermission(actor, "dashboard:read")
    const report = await getAnalyticsReport(actor.tenantId, { preset, from, to })
    return NextResponse.json(report)
  } catch (error) {
    return handleApiError(error, "GET /api/reports")
  }
}
