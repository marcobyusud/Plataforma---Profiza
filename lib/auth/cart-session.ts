import type { NextRequest, NextResponse } from "next/server"
import { isProduction } from "../env"

export const CART_SESSION_COOKIE = "profiza_cart_session"

export function extractCartSessionId(
  req: NextRequest,
  bodySessionId?: string | null
): string | null {
  return (
    req.cookies.get(CART_SESSION_COOKIE)?.value ||
    req.headers.get("x-cart-session")?.trim() ||
    req.nextUrl.searchParams.get("sessionId")?.trim() ||
    bodySessionId?.trim() ||
    null
  )
}

export function attachCartSessionCookie(
  res: NextResponse,
  sessionId: string
): void {
  res.cookies.set(CART_SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction(),
    path: "/api/public",
    maxAge: 60 * 60 * 24 * 7,
  })
}
