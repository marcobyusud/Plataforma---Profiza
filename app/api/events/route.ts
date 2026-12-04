import type { NextRequest } from "next/server"
import { requireAuth } from "@/lib/auth/session"
import { prisma } from "@/lib/prisma"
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
    let sessionCheck: ReturnType<typeof setInterval> | null = null

    const cleanup = () => {
      if (unsubscribe) {
        unsubscribe()
        unsubscribe = null
      }
      if (heartbeat) {
        clearInterval(heartbeat)
        heartbeat = null
      }
      if (sessionCheck) {
        clearInterval(sessionCheck)
        sessionCheck = null
      }
    }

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
            cleanup()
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
            cleanup()
          }
        }, 25000)

        // Revalidate session every 5 minutes so revoked sessions close the SSE stream
        sessionCheck = setInterval(() => {
          void prisma.session
            .findUnique({
              where: { id: actor.sessionId },
              select: { revokedAt: true, expiresAt: true },
            })
            .then((sess) => {
              if (!sess || sess.revokedAt || sess.expiresAt < new Date()) {
                cleanup()
                try {
                  controller.close()
                } catch {
                  // already closed
                }
              }
            })
            .catch(() => undefined)
        }, 5 * 60 * 1000)

        req.signal.addEventListener("abort", () => {
          cleanup()
          try {
            controller.close()
          } catch {
            // already closed
          }
        })
      },
      cancel() {
        cleanup()
      },
    })

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    })
  } catch (error) {
    return handleApiError(error, "GET /api/events")
  }
}
