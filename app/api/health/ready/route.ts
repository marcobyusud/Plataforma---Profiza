import { NextResponse } from "next/server"
import { checkDatabaseConnection } from "@/lib/prisma"
import { checkRedisConnection } from "@/lib/redis"
import { validateRuntimeEnv, isProduction } from "@/lib/env"
import { getActiveStorageDriver } from "@/lib/storage/storage.service"
import { isMailConfigured } from "@/lib/services/mail.service"

export async function GET() {
  const [db, redis] = await Promise.all([
    checkDatabaseConnection(),
    checkRedisConnection(),
  ])
  const env = validateRuntimeEnv()

  const ready = db.ok && env.ok && (!redis.configured || redis.ok)

  return NextResponse.json(
    {
      status: ready ? "ready" : "not_ready",
      service: "profiza",
      timestamp: new Date().toISOString(),
      checks: {
        database: {
          ok: db.ok,
          provider: db.provider,
          latencyMs: db.latencyMs,
          ...(db.error ? { error: db.error } : {}),
        },
        redis: {
          configured: redis.configured,
          ok: redis.ok,
          ...(redis.latencyMs !== undefined ? { latencyMs: redis.latencyMs } : {}),
        },
        storage: {
          provider: getActiveStorageDriver(),
        },
        mail: {
          configured: isMailConfigured(),
        },
        env: {
          ok: env.ok,
          ...(isProduction()
            ? { errorCount: env.errors.length, warningCount: env.warnings.length }
            : { errors: env.errors, warnings: env.warnings }),
        },
      },
    },
    { status: ready ? 200 : 503 }
  )
}
