import type { NextRequest } from "next/server"
import { requireAuth } from "@/lib/auth/session"
import {
  getEventsSince,
  subscribeTenantEvents,
  type RealtimeEvent,
} from "@/lib/realtime/event-bus"
import { handleApiError } from "@/lib/errors"

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAuth(req)
    const lastEventId =
      req.headers.get("last-event-id") || req.nextUrl.searchParams.get("lastEventId")

    const encoder = new TextEncoder()
    let unsubscribe: (() => void) | null = null
    let heartbeat: ReturnType<typeof setInterval> | null = null

    const stream = new ReadableStream({
      start(controller) {
        const pushEvent = (event: RealtimeEvent) => {
          try {
            controller.enqueue(
              encoder.encode(
                `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
              )
            )
          } catch {
            // client closed stream
          }
        }

        // Send initial connected frame
        controller.enqueue(
          encoder.encode(
            `event: connected\ndata: ${JSON.stringify({
              tenantId: actor.tenantId,
              connectedAt: new Date().toISOString(),
            })}\n\n`
          )
        )

        // Replay missed events on reconnection
        for (const missed of getEventsSince(actor.tenantId, lastEventId)) {
          pushEvent(missed)
        }

        unsubscribe = subscribeTenantEvents(actor.tenantId, pushEvent)
        heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(`: keepalive ${Date.now()}\n\n`))
          } catch {
            // closed
          }
        }, 25000)

        req.signal.addEventListener("abort", () => {
          if (unsubscribe) unsubscribe()
          if (heartbeat) clearInterval(heartbeat)
          try {
            controller.close()
          } catch {
            // already closed
          }
        })
      },
      cancel() {
        if (unsubscribe) unsubscribe()
        if (heartbeat) clearInterval(heartbeat)
      },
    })

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    })
  } catch (error) {
    return handleApiError(error, "GET /api/events")
  }
}
