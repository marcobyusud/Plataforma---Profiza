import { RateLimitError } from "../errors"
import { getRedisClient } from "../redis"

interface Bucket {
  count: number
  resetAt: number
}

const globalForRateLimit = globalThis as unknown as {
  __profizaRateLimits?: Map<string, Bucket>
}

function getStore(): Map<string, Bucket> {
  if (!globalForRateLimit.__profizaRateLimits) {
    globalForRateLimit.__profizaRateLimits = new Map()
  }
  return globalForRateLimit.__profizaRateLimits
}

function checkRateLimitInMemory(
  key: string,
  limit: number,
  windowMs: number
): { remaining: number; resetAt: number } {
  const store = getStore()
  const now = Date.now()

  // Opportunistic cleanup to keep memory bounded
  if (store.size > 5000) {
    for (const [k, b] of store.entries()) {
      if (b.resetAt <= now) store.delete(k)
    }
  }

  const current = store.get(key)
  if (!current || current.resetAt <= now) {
    const next: Bucket = { count: 1, resetAt: now + windowMs }
    store.set(key, next)
    return { remaining: Math.max(0, limit - 1), resetAt: next.resetAt }
  }

  if (current.count >= limit) {
    throw new RateLimitError(
      `Limite de requisições excedido. Tente novamente em ${Math.ceil(
        (current.resetAt - now) / 1000
      )}s.`
    )
  }

  current.count += 1
  return { remaining: Math.max(0, limit - current.count), resetAt: current.resetAt }
}

/**
 * Synchronous in-memory rate limit (kept for compatibility across route handlers).
 * For multi-replica distributed enforcement when REDIS_URL is configured, use checkRateLimitAsync.
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): { remaining: number; resetAt: number } {
  return checkRateLimitInMemory(key, limit, windowMs)
}

/**
 * Distributed rate limit backed by Redis (Railway Redis) when REDIS_URL is set,
 * falling back seamlessly to in-memory storage on single-instance deployments or Redis outage.
 */
export async function checkRateLimitAsync(
  key: string,
  limit: number,
  windowMs: number
): Promise<{ remaining: number; resetAt: number }> {
  const redis = getRedisClient()
  if (!redis || redis.status !== "ready") {
    return checkRateLimitInMemory(key, limit, windowMs)
  }

  const redisKey = `profiza:rl:${key}`
  try {
    const count = await redis.incr(redisKey)
    let ttlMs = await redis.pttl(redisKey)
    if (count === 1 || ttlMs < 0) {
      await redis.pexpire(redisKey, windowMs)
      ttlMs = windowMs
    }
    const resetAt = Date.now() + Math.max(ttlMs, 1000)
    if (count > limit) {
      throw new RateLimitError(
        `Limite de requisições excedido. Tente novamente em ${Math.ceil(
          Math.max(ttlMs, 1000) / 1000
        )}s.`
      )
    }
    return { remaining: Math.max(0, limit - count), resetAt }
  } catch (err) {
    if (err instanceof RateLimitError) throw err
    return checkRateLimitInMemory(key, limit, windowMs)
  }
}

export function clearRateLimitsForTests() {
  getStore().clear()
}
