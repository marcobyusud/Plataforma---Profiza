import crypto from "node:crypto"
import { EventEmitter } from "node:events"
import { getRedisClient, getRedisSubscriber, isRedisConfigured } from "../redis"
import { logger } from "../logger"

export type RealtimeEventType =
  | "order.created"
  | "order.updated"
  | "order.status_changed"
  | "kitchen.updated"
  | "whatsapp.message"
  | "whatsapp.conversation_updated"
  | "payment.updated"
  | "stock.updated"
  | "stock.low"
  | "catalog.updated"
  | "customer.updated"
  | "menu.updated"
  | "notification.created"
  | "ping"

export interface RealtimeEvent {
  id: string
  tenantId: string
  type: RealtimeEventType
  payload: Record<string, unknown>
  timestamp: string
}

const REDIS_CHANNEL = "profiza:realtime"
const MAX_EVENTS_PER_TENANT = 100
const MAX_TENANT_BUFFERS = 500

const globalForBus = globalThis as unknown as {
  __profizaEventBus?: EventEmitter
  __profizaEventSeq?: number
  __profizaTenantEvents?: Map<string, RealtimeEvent[]>
  __profizaInstanceId?: string
  __profizaRedisBridgeReady?: boolean
}

function getInstanceId(): string {
  if (!globalForBus.__profizaInstanceId) {
    globalForBus.__profizaInstanceId = crypto.randomBytes(6).toString("hex")
  }
  return globalForBus.__profizaInstanceId
}

function getBus(): EventEmitter {
  if (!globalForBus.__profizaEventBus) {
    const emitter = new EventEmitter()
    emitter.setMaxListeners(500)
    globalForBus.__profizaEventBus = emitter
  }
  return globalForBus.__profizaEventBus
}

function getTenantBuffers(): Map<string, RealtimeEvent[]> {
  if (!globalForBus.__profizaTenantEvents) {
    globalForBus.__profizaTenantEvents = new Map()
  }
  return globalForBus.__profizaTenantEvents
}

function recordAndEmitLocally(event: RealtimeEvent) {
  const buffers = getTenantBuffers()
  let list = buffers.get(event.tenantId)
  if (!list) {
    if (buffers.size >= MAX_TENANT_BUFFERS) {
      const oldestKey = buffers.keys().next().value
      if (oldestKey) buffers.delete(oldestKey)
    }
    list = []
    buffers.set(event.tenantId, list)
  }
  list.push(event)
  if (list.length > MAX_EVENTS_PER_TENANT) {
    list.splice(0, list.length - MAX_EVENTS_PER_TENANT)
  }

  getBus().emit(`tenant:${event.tenantId}`, event)
}

function ensureRedisBridge() {
  if (globalForBus.__profizaRedisBridgeReady || !isRedisConfigured()) return
  const sub = getRedisSubscriber()
  if (!sub) return
  globalForBus.__profizaRedisBridgeReady = true

  void sub.subscribe(REDIS_CHANNEL).catch((err) => {
    logger.warn("Failed to subscribe to Redis realtime channel", {
      message: err instanceof Error ? err.message : String(err),
    })
  })

  sub.on("message", (channel, raw) => {
    if (channel !== REDIS_CHANNEL) return
    try {
      const parsed = JSON.parse(raw) as {
        source?: string
        event?: RealtimeEvent
      }
      if (!parsed.event || parsed.source === getInstanceId()) return
      recordAndEmitLocally(parsed.event)
    } catch {
      // ignore malformed messages
    }
  })
}

export function publishRealtimeEvent(
  tenantId: string,
  type: RealtimeEventType,
  payload: Record<string, unknown>
): RealtimeEvent {
  ensureRedisBridge()
  globalForBus.__profizaEventSeq = (globalForBus.__profizaEventSeq ?? 0) + 1
  const event: RealtimeEvent = {
    id: `${Date.now()}-${getInstanceId()}-${globalForBus.__profizaEventSeq}`,
    tenantId,
    type,
    payload,
    timestamp: new Date().toISOString(),
  }

  recordAndEmitLocally(event)

  // Fan out to sibling replicas when Railway Redis is enabled
  const redis = getRedisClient()
  if (redis && redis.status === "ready") {
    void redis
      .publish(
        REDIS_CHANNEL,
        JSON.stringify({ source: getInstanceId(), event })
      )
      .catch(() => undefined)
  }

  return event
}

export function subscribeTenantEvents(
  tenantId: string,
  listener: (event: RealtimeEvent) => void
): () => void {
  ensureRedisBridge()
  const channel = `tenant:${tenantId}`
  const bus = getBus()
  bus.on(channel, listener)
  return () => {
    bus.off(channel, listener)
  }
}

export function getEventsSince(
  tenantId: string,
  lastEventId?: string | null
): RealtimeEvent[] {
  if (!lastEventId) return []
  const list = getTenantBuffers().get(tenantId)
  if (!list || list.length === 0) return []
  const idx = list.findIndex((e) => e.id === lastEventId)
  if (idx < 0) return []
  return list.slice(idx + 1)
}
