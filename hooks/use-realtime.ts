"use client"

import * as React from "react"
import { useAuth, type SharedRealtimeEvent } from "./use-auth"

export type ClientRealtimeEvent = SharedRealtimeEvent

/**
 * Subscribes to the single shared tenant SSE stream maintained by `AuthProvider`.
 * Avoids duplicate browser EventSource connections and reconnects automatically
 * when switching tenants.
 */
export function useRealtimeEvents(
  onEvent: (event: ClientRealtimeEvent) => void,
  enabled = true
) {
  const { realtimeConnected, subscribeRealtime } = useAuth()
  const callbackRef = React.useRef(onEvent)

  React.useEffect(() => {
    callbackRef.current = onEvent
  }, [onEvent])

  React.useEffect(() => {
    if (!enabled) return
    return subscribeRealtime((event) => {
      callbackRef.current(event)
    })
  }, [enabled, subscribeRealtime])

  return { connected: realtimeConnected }
}
