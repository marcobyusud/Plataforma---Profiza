import Redis from "ioredis"
import { logger } from "./logger"

const globalForRedis = globalThis as unknown as {
  __profizaRedis?: Redis | null
  __profizaRedisSub?: Redis | null
  __profizaRedisConfiguredUrl?: string
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.REDIS_URL?.trim())
}

function createRedisConnection(label: string): Redis | null {
  const url = process.env.REDIS_URL?.trim()
  if (!url) return null

  const client = new Redis(url, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: false,
    retryStrategy(times) {
      if (times > 10) return null
      return Math.min(times * 250, 3000)
    },
  })

  client.on("error", (err) => {
    logger.warn(`Redis (${label}) connection error`, { message: err.message })
  })

  return client
}

export function getRedisClient(): Redis | null {
  const url = process.env.REDIS_URL?.trim() || ""
  if (!url) return null
  if (
    !globalForRedis.__profizaRedis ||
    globalForRedis.__profizaRedisConfiguredUrl !== url
  ) {
    if (globalForRedis.__profizaRedis) {
      void globalForRedis.__profizaRedis.quit().catch(() => undefined)
    }
    globalForRedis.__profizaRedis = createRedisConnection("cmd")
    globalForRedis.__profizaRedisConfiguredUrl = url
  }
  return globalForRedis.__profizaRedis
}

export function getRedisSubscriber(): Redis | null {
  const url = process.env.REDIS_URL?.trim() || ""
  if (!url) return null
  if (!globalForRedis.__profizaRedisSub) {
    globalForRedis.__profizaRedisSub = createRedisConnection("sub")
  }
  return globalForRedis.__profizaRedisSub
}

export async function checkRedisConnection(): Promise<{
  configured: boolean
  ok: boolean
  latencyMs?: number
}> {
  if (!isRedisConfigured()) {
    return { configured: false, ok: true }
  }
  const client = getRedisClient()
  if (!client) return { configured: false, ok: true }
  const start = Date.now()
  try {
    const pong = await client.ping()
    return { configured: true, ok: pong === "PONG", latencyMs: Date.now() - start }
  } catch {
    return { configured: true, ok: false, latencyMs: Date.now() - start }
  }
}

export async function disconnectRedis(): Promise<void> {
  if (globalForRedis.__profizaRedis) {
    await globalForRedis.__profizaRedis.quit().catch(() => undefined)
    globalForRedis.__profizaRedis = null
  }
  if (globalForRedis.__profizaRedisSub) {
    await globalForRedis.__profizaRedisSub.quit().catch(() => undefined)
    globalForRedis.__profizaRedisSub = null
  }
}
