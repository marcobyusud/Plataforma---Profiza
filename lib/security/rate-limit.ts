import { RateLimitError } from "../errors"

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

export function checkRateLimit(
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

export function clearRateLimitsForTests() {
  getStore().clear()
}
