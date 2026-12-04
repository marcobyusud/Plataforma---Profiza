import { Prisma, PrismaClient } from "@prisma/client"
import { logger } from "./logger"
import { isProduction } from "./env"
import { disconnectRedis } from "./redis"

const globalForPrisma = globalThis as unknown as {
  __profizaPrisma?: PrismaClient
  __profizaPrismaUrl?: string
  __profizaShutdownRegistered?: boolean
}

export function createPrismaClient(url?: string): PrismaClient {
  const client = new PrismaClient({
    ...(url ? { datasourceUrl: url } : {}),
    log:
      process.env.NODE_ENV === "development"
        ? [
            { emit: "event", level: "error" },
            { emit: "event", level: "warn" },
          ]
        : [{ emit: "event", level: "error" }],
  })

  // Attach Prisma log events so warnings and errors appear in structured logs
  const eventClient = client as unknown as {
    $on: (
      event: "error" | "warn",
      cb: (e: { message: string; target?: string }) => void
    ) => void
  }
  eventClient.$on("error", (e) => {
    logger.error("Prisma client error", { message: e.message, target: e.target })
  })
  if (process.env.NODE_ENV === "development") {
    eventClient.$on("warn", (e) => {
      logger.warn("Prisma client warning", { message: e.message, target: e.target })
    })
  }

  return client
}

function registerGracefulShutdown() {
  if (globalForPrisma.__profizaShutdownRegistered || typeof process === "undefined") {
    return
  }
  globalForPrisma.__profizaShutdownRegistered = true

  const shutdown = async (signal: string) => {
    logger.info("Graceful shutdown signal received", { signal })
    try {
      await Promise.allSettled([
        globalForPrisma.__profizaPrisma?.$disconnect(),
        disconnectRedis(),
      ])
    } catch {
      // ignore disconnect errors on exit
    }
  }

  process.once("SIGTERM", () => {
    void shutdown("SIGTERM")
  })
  process.once("SIGINT", () => {
    void shutdown("SIGINT")
  })
}

export function getPrisma(): PrismaClient {
  const currentUrl = process.env.DATABASE_URL?.trim() || ""
  if (
    !globalForPrisma.__profizaPrisma ||
    (currentUrl && globalForPrisma.__profizaPrismaUrl !== currentUrl)
  ) {
    if (globalForPrisma.__profizaPrisma) {
      void globalForPrisma.__profizaPrisma.$disconnect().catch(() => undefined)
    }
    globalForPrisma.__profizaPrisma = createPrismaClient(currentUrl || undefined)
    globalForPrisma.__profizaPrismaUrl = currentUrl
    registerGracefulShutdown()
  }
  return globalForPrisma.__profizaPrisma
}

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getPrisma()
    const value = Reflect.get(client, prop, receiver)
    return typeof value === "function" ? value.bind(client) : value
  },
})

export type PrismaTx = Prisma.TransactionClient

/**
 * Executes a Prisma transaction with the Supabase PostgreSQL RLS session variable
 * `app.current_tenant_id` scoped via `SET LOCAL`, ensuring defense-in-depth tenant
 * isolation even when connecting via PgBouncer / Supabase Transaction Pooler.
 */
export async function withTenantRls<T>(
  tenantId: string,
  fn: (tx: PrismaTx) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`
    return fn(tx)
  })
}

export interface DatabaseHealth {
  ok: boolean
  configured: boolean
  provider: "postgresql"
  latencyMs?: number
  error?: string
}

export async function checkDatabaseConnection(): Promise<DatabaseHealth> {
  const configured = Boolean(process.env.DATABASE_URL?.trim())
  if (!configured) {
    return {
      ok: false,
      configured: false,
      provider: "postgresql",
      error: isProduction()
        ? "Banco de dados não configurado."
        : "Variável DATABASE_URL não configurada.",
    }
  }

  const start = Date.now()
  try {
    await prisma.$queryRaw`SELECT 1`
    return {
      ok: true,
      configured: true,
      provider: "postgresql",
      latencyMs: Date.now() - start,
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Falha ao conectar no PostgreSQL"
    logger.error("PostgreSQL healthcheck failed", { message })
    return {
      ok: false,
      configured: true,
      provider: "postgresql",
      latencyMs: Date.now() - start,
      // Never expose raw DB hostnames/credentials in production health responses
      error: isProduction() ? "Banco de dados indisponível." : message,
    }
  }
}

/**
 * Exact monetary conversion helpers between PostgreSQL NUMERIC(12,2) / Prisma.Decimal
 * and integer cents for safe arithmetic without floating-point rounding drift.
 */
export function decimalToCents(
  value: Prisma.Decimal | number | string | null | undefined
): number {
  if (value === null || value === undefined) return 0
  if (typeof value === "number") return Math.round(value * 100)
  const str = typeof value === "string" ? value : value.toFixed(2)
  const negative = str.startsWith("-")
  const clean = negative ? str.slice(1) : str
  const [whole, frac = ""] = clean.split(".")
  const paddedFrac = (frac + "00").slice(0, 2)
  const cents = Number.parseInt(whole || "0", 10) * 100 + Number.parseInt(paddedFrac, 10)
  return negative ? -cents : cents
}

export function centsToDecimal(cents: number): Prisma.Decimal {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0
  const sign = safe < 0 ? "-" : ""
  const abs = Math.abs(safe)
  const whole = Math.floor(abs / 100)
  const frac = String(abs % 100).padStart(2, "0")
  return new Prisma.Decimal(`${sign}${whole}.${frac}`)
}

export function isPrismaUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const e = error as { name?: string; code?: string; message?: string }
  return (
    e.name === "PrismaClientInitializationError" ||
    e.code === "P1001" ||
    e.code === "P1002" ||
    e.code === "P1003" ||
    e.code === "P1012" ||
    Boolean(e.message?.includes("Can't reach database server")) ||
    Boolean(e.message?.includes("Environment variable not found: DATABASE_URL"))
  )
}
