import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { getAllowedOrigins, isProduction } from "@/lib/env"

const SESSION_COOKIE_NAME = "profiza_session"

const PUBLIC_PATHS = [
  "/login",
  "/accept-invite",
  "/menu",
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/auth/verify-email",
  "/api/auth/accept-invite",
  "/api/public",
  "/api/webhooks",
  "/api/health",
]

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

function buildContentSecurityPolicy(): string {
  const supabaseOrigin = process.env.SUPABASE_URL
    ? new URL(process.env.SUPABASE_URL).origin
    : "https://*.supabase.co"
  const scriptSrc = isProduction()
    ? "'self' 'unsafe-inline'"
    : "'self' 'unsafe-inline' 'unsafe-eval'"
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https: ${supabaseOrigin}`,
    `media-src 'self' data: blob: https: ${supabaseOrigin}`,
    "font-src 'self' data:",
    `connect-src 'self' https: ${supabaseOrigin}`,
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ")
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const requestId =
    request.headers.get("x-request-id")?.trim().slice(0, 64) ||
    crypto.randomUUID()

  // Handle CORS preflight on /api/*
  if (pathname.startsWith("/api/") && request.method === "OPTIONS") {
    const origin = request.headers.get("origin") ?? ""
    const allowed = getAllowedOrigins()
    const isPublicApi = pathname.startsWith("/api/public/")
    const headers: Record<string, string> = {
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, X-Idempotency-Key, X-Cart-Session, X-Request-Id",
      Vary: "Origin",
      "X-Request-Id": requestId,
    }
    if (origin && allowed.includes(origin)) {
      headers["Access-Control-Allow-Origin"] = origin
      headers["Access-Control-Allow-Credentials"] = "true"
    } else if (isPublicApi) {
      // Public API without credentials wildcard (spec-compliant)
      headers["Access-Control-Allow-Origin"] = "*"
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

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("x-request-id", requestId)

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  })

  // Correlation & Security headers
  response.headers.set("X-Request-Id", requestId)
  response.headers.set("X-Content-Type-Options", "nosniff")
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin")
  response.headers.set("X-Frame-Options", "SAMEORIGIN")
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  )
  response.headers.set("Content-Security-Policy", buildContentSecurityPolicy())
  if (isProduction()) {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    )
  }

  // CORS headers for API responses
  if (pathname.startsWith("/api/")) {
    const origin = request.headers.get("origin") ?? ""
    const allowed = getAllowedOrigins()
    response.headers.set("Vary", "Origin")
    if (origin && allowed.includes(origin)) {
      response.headers.set("Access-Control-Allow-Origin", origin)
      response.headers.set("Access-Control-Allow-Credentials", "true")
    }
  }

  return response
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|webp|gif|ico)$).*)",
  ],
}
