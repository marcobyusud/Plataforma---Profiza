import { NextResponse } from "next/server"
import { checkDatabaseConnection } from "@/lib/prisma"

export async function GET() {
  const db = await checkDatabaseConnection()
  return NextResponse.json(
    {
      status: db.ok ? "ok" : "degraded",
      service: "profiza",
      timestamp: new Date().toISOString(),
      database: db,
    },
    { status: db.ok ? 200 : 503 }
  )
}
