import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"

const SESSION_COOKIE_NAME = "profiza_session"

const PUBLIC_PATHS = [
  "/login",
  "/menu",
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/auth/verify-email",
  "/api/public",
  "/api/webhooks",
  "/api/health",
]

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

function getAllowedOrigins(): string[] {
  return (process.env.CORS_ALLOWED_ORIGINS || "http://localhost:3000")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean)
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Handle CORS preflight on /api/*
  if (pathname.startsWith("/api/") && request.method === "OPTIONS") {
    const origin = request.headers.get("origin") ?? ""
    const allowed = getAllowedOrigins()
    const headers: Record<string, string> = {
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Idempotency-Key",
      "Access-Control-Allow-Credentials": "true",
    }
    if (allowed.includes(origin) || pathname.startsWith("/api/public/")) {
      headers["Access-Control-Allow-Origin"] = origin || "*"
    }
    return new NextResponse(null, { status: 204, headers })
  }

  const hasSessionCookie = Boolean(request.cookies.get(SESSION_COOKIE_NAME)?.value)

  // Optimistic auth redirect for protected UI pages (authoritative check happens in server/API)
  if (!pathname.startsWith("/api/") && !isPublicPath(pathname) && !hasSessionCookie) {
    const loginUrl = new URL("/login", request.url)
    if (pathname !== "/") {
      loginUrl.searchParams.set("next", pathname)
    }
    return NextResponse.redirect(loginUrl)
  }

  const response = NextResponse.next()

  // Security headers
  response.headers.set("X-Content-Type-Options", "nosniff")
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin")
  response.headers.set("X-Frame-Options", "SAMEORIGIN")
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")

  // CORS headers for API responses
  if (pathname.startsWith("/api/")) {
    const origin = request.headers.get("origin") ?? ""
    const allowed = getAllowedOrigins()
    if (origin && allowed.includes(origin)) {
      response.headers.set("Access-Control-Allow-Origin", origin)
      response.headers.set("Access-Control-Allow-Credentials", "true")
    }
  }

  return response
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|uploads/|.*\\.(?:svg|png|jpg|jpeg|webp|gif|ico)$).*)",
  ],
}
