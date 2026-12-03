import { EventEmitter } from "node:events"

export type RealtimeEventType =
  | "order.created"
  | "order.updated"
  | "order.status_changed"
  | "kitchen.updated"
  | "whatsapp.message"
  | "whatsapp.conversation_updated"
  | "payment.updated"
  | "stock.low"
  | "notification.created"
  | "ping"

export interface RealtimeEvent {
  id: string
  tenantId: string
  type: RealtimeEventType
  payload: Record<string, unknown>
  timestamp: string
}

const globalForBus = globalThis as unknown as {
  __profizaEventBus?: EventEmitter
  __profizaEventSeq?: number
  __profizaRecentEvents?: RealtimeEvent[]
}

function getBus(): EventEmitter {
  if (!globalForBus.__profizaEventBus) {
    const emitter = new EventEmitter()
    emitter.setMaxListeners(200)
    globalForBus.__profizaEventBus = emitter
  }
  return globalForBus.__profizaEventBus
}

function getRecent(): RealtimeEvent[] {
  if (!globalForBus.__profizaRecentEvents) {
    globalForBus.__profizaRecentEvents = []
  }
  return globalForBus.__profizaRecentEvents
}

export function publishRealtimeEvent(
  tenantId: string,
  type: RealtimeEventType,
  payload: Record<string, unknown>
): RealtimeEvent {
  globalForBus.__profizaEventSeq = (globalForBus.__profizaEventSeq ?? 0) + 1
  const event: RealtimeEvent = {
    id: `${Date.now()}-${globalForBus.__profizaEventSeq}`,
    tenantId,
    type,
    payload,
    timestamp: new Date().toISOString(),
  }

  const recent = getRecent()
  recent.push(event)
  if (recent.length > 200) {
    recent.splice(0, recent.length - 200)
  }

  getBus().emit(`tenant:${tenantId}`, event)
  return event
}

export function subscribeTenantEvents(
  tenantId: string,
  listener: (event: RealtimeEvent) => void
): () => void {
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
  const recent = getRecent().filter((e) => e.tenantId === tenantId)
  const idx = recent.findIndex((e) => e.id === lastEventId)
  if (idx < 0) return []
  return recent.slice(idx + 1)
}
