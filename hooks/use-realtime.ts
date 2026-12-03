"use client"

import * as React from "react"

export interface ClientRealtimeEvent {
  id: string
  type: string
  tenantId: string
  payload: Record<string, unknown>
  timestamp: string
}

export function useRealtimeEvents(
  onEvent: (event: ClientRealtimeEvent) => void,
  enabled = true
) {
  const [connected, setConnected] = React.useState(false)
  const callbackRef = React.useRef(onEvent)

  React.useEffect(() => {
    callbackRef.current = onEvent
  }, [onEvent])

  React.useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return

    let es: EventSource | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let closed = false
    let retryDelay = 2000

    const connect = () => {
      if (closed) return
      es = new EventSource("/api/events")

      es.addEventListener("connected", () => {
        setConnected(true)
        retryDelay = 2000
      })

      const eventTypes = [
        "order.created",
        "order.updated",
        "order.status_changed",
        "kitchen.updated",
        "whatsapp.message",
        "whatsapp.conversation_updated",
        "payment.updated",
        "stock.low",
        "notification.created",
      ]

      for (const type of eventTypes) {
        es.addEventListener(type, (msg) => {
          try {
            const parsed = JSON.parse((msg as MessageEvent).data) as ClientRealtimeEvent
            callbackRef.current(parsed)
          } catch {
            // ignore malformed event
          }
        })
      }

      es.onerror = () => {
        setConnected(false)
        es?.close()
        if (!closed) {
          retryTimer = setTimeout(connect, retryDelay)
          retryDelay = Math.min(30000, retryDelay * 2)
        }
      }
    }

    connect()

    return () => {
      closed = true
      setConnected(false)
      if (retryTimer) clearTimeout(retryTimer)
      es?.close()
    }
  }, [enabled])

  return { connected }
}
