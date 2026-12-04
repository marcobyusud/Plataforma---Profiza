import { NextResponse } from "next/server"
import { checkDatabaseConnection } from "@/lib/prisma"
import { checkRedisConnection } from "@/lib/redis"
import { getActiveStorageDriver } from "@/lib/storage/storage.service"

export async function GET() {
  const [db, redis] = await Promise.all([
    checkDatabaseConnection(),
    checkRedisConnection(),
  ])
  return NextResponse.json(
    {
      status: db.ok ? "ok" : "degraded",
      service: "profiza",
      timestamp: new Date().toISOString(),
      database: db,
      redis,
      storage: getActiveStorageDriver(),
    },
    { status: db.ok ? 200 : 503 }
  )
}
