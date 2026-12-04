import { cookies, headers } from "next/headers"
import type { NextRequest } from "next/server"
import { prisma } from "../prisma"
import { sha256, generateToken } from "../security/crypto"
import { AuthError, ForbiddenError } from "../errors"
import { getAllowedOrigins, isProduction } from "../env"
import {
  resolveEffectivePermissions,
  type Permission,
  type RoleKey,
} from "../services/rbac-definitions"

export const SESSION_COOKIE_NAME = "profiza_session"

export interface ActorContext {
  sessionId: string
  userId: string
  name: string
  email: string
  isSuperAdmin: boolean
  tenantId: string
  tenantName: string
  tenantSlug: string
  storeId: string | null
  role: RoleKey
  permissions: Set<Permission>
  ipAddress: string | null
  userAgent: string | null
}

export function getSessionTtlMs(): number {
  const hours = Number.parseInt(process.env.SESSION_TTL_HOURS || "168", 10)
  return (Number.isFinite(hours) && hours > 0 ? hours : 168) * 3600 * 1000
}

export function parseDeviceName(userAgent: string | null): string {
  if (!userAgent) return "Dispositivo desconhecido"
  const ua = userAgent.toLowerCase()
  const os = ua.includes("iphone") || ua.includes("ipad")
    ? "iOS"
    : ua.includes("android")
      ? "Android"
      : ua.includes("mac os")
        ? "macOS"
        : ua.includes("windows")
          ? "Windows"
          : ua.includes("linux")
            ? "Linux"
            : "Web"
  const browser = ua.includes("edg/")
    ? "Edge"
    : ua.includes("chrome/")
      ? "Chrome"
      : ua.includes("firefox/")
        ? "Firefox"
        : ua.includes("safari/")
          ? "Safari"
          : "Navegador"
  return `${browser} · ${os}`
}

function extractClientIp(
  forwardedFor: string | null,
  realIp: string | null,
  cfIp: string | null
): string {
  // Prefer single proxy headers when set by Cloudflare / Railway / Nginx
  const candidate =
    cfIp?.trim() ||
    realIp?.trim() ||
    (process.env.TRUST_PROXY === "false"
      ? "127.0.0.1"
      : forwardedFor?.split(",")[0]?.trim()) ||
    "127.0.0.1"
  return candidate.slice(0, 64)
}

export async function extractRequestMeta(req?: NextRequest) {
  if (req) {
    const ip = extractClientIp(
      req.headers.get("x-forwarded-for"),
      req.headers.get("x-real-ip"),
      req.headers.get("cf-connecting-ip")
    )
    const userAgent = req.headers.get("user-agent")
    return { ipAddress: ip, userAgent }
  }
  const h = await headers()
  const ip = extractClientIp(
    h.get("x-forwarded-for"),
    h.get("x-real-ip"),
    h.get("cf-connecting-ip")
  )
  const userAgent = h.get("user-agent")
  return { ipAddress: ip, userAgent }
}

export async function createSessionRecord(input: {
  userId: string
  tenantId: string
  ipAddress?: string | null
  userAgent?: string | null
}) {
  const rawToken = generateToken(32)
  const tokenHash = sha256(rawToken)
  const expiresAt = new Date(Date.now() + getSessionTtlMs())

  const session = await prisma.session.create({
    data: {
      userId: input.userId,
      tenantId: input.tenantId,
      tokenHash,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      deviceName: parseDeviceName(input.userAgent ?? null),
      expiresAt,
      lastSeenAt: new Date(),
    },
  })

  return { rawToken, session }
}

export async function setSessionCookie(rawToken: string, expiresAt: Date) {
  const cookieStore = await cookies()
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  })
}

export async function clearSessionCookie() {
  const cookieStore = await cookies()
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  })
}

export async function resolveActorFromToken(
  rawToken: string | undefined | null,
  meta?: { ipAddress: string | null; userAgent: string | null }
): Promise<ActorContext | null> {
  if (!rawToken) return null
  const tokenHash = sha256(rawToken)

  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: true,
      tenant: true,
    },
  })

  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    return null
  }

  if (
    session.user.status !== "ACTIVE" ||
    session.tenant.status === "SUSPENDED" ||
    session.tenant.status === "CANCELLED"
  ) {
    return null
  }

  const membership = await prisma.tenantMember.findUnique({
    where: {
      tenantId_userId: {
        tenantId: session.tenantId,
        userId: session.userId,
      },
    },
  })

  if (!membership || !membership.active) {
    if (!session.user.isSuperAdmin) {
      return null
    }
  }

  const role: RoleKey = (membership?.role as RoleKey) ?? (session.user.isSuperAdmin ? "SUPER_ADMIN" : "ATTENDANT")
  const customGranted = Array.isArray(membership?.customPermissions)
    ? (membership.customPermissions as string[])
    : []
  const customDenied = Array.isArray(membership?.deniedPermissions)
    ? (membership.deniedPermissions as string[])
    : []

  const permissions = resolveEffectivePermissions(
    role,
    session.user.isSuperAdmin,
    customGranted,
    customDenied
  )

  // Refresh lastSeenAt lazily (at most once per 5 minutes)
  if (Date.now() - session.lastSeenAt.getTime() > 5 * 60 * 1000) {
    void prisma.session
      .update({
        where: { id: session.id },
        data: { lastSeenAt: new Date() },
      })
      .catch(() => undefined)
  }

  return {
    sessionId: session.id,
    userId: session.user.id,
    name: session.user.name,
    email: session.user.email,
    isSuperAdmin: session.user.isSuperAdmin,
    tenantId: session.tenant.id,
    tenantName: session.tenant.name,
    tenantSlug: session.tenant.slug,
    storeId: membership?.storeId ?? null,
    role,
    permissions,
    ipAddress: meta?.ipAddress ?? session.ipAddress ?? null,
    userAgent: meta?.userAgent ?? session.userAgent ?? null,
  }
}

export async function getCurrentActor(req?: NextRequest): Promise<ActorContext | null> {
  const rawToken = req
    ? req.cookies.get(SESSION_COOKIE_NAME)?.value
    : (await cookies()).get(SESSION_COOKIE_NAME)?.value
  const meta = await extractRequestMeta(req)
  return resolveActorFromToken(rawToken, meta)
}

export async function requireAuth(req?: NextRequest): Promise<ActorContext> {
  const actor = await getCurrentActor(req)
  if (!actor) {
    throw new AuthError("Sessão expirada ou não autenticada. Faça login novamente.")
  }
  return actor
}

export function assertPermission(actor: ActorContext, permission: Permission): void {
  if (actor.isSuperAdmin || actor.permissions.has(permission)) {
    return
  }
  throw new ForbiddenError(`Permissão necessária: ${permission}`)
}

export async function requirePermission(
  permission: Permission,
  req?: NextRequest
): Promise<ActorContext> {
  const actor = await requireAuth(req)
  assertPermission(actor, permission)
  return actor
}

export async function requireSuperAdmin(req?: NextRequest): Promise<ActorContext> {
  const actor = await requireAuth(req)
  if (!actor.isSuperAdmin) {
    throw new ForbiddenError("Acesso restrito a Super Administradores da plataforma.")
  }
  return actor
}

export function getDefaultHomeRoute(
  permissions: Iterable<string>,
  isSuperAdmin = false
): string {
  if (isSuperAdmin) return "/"
  const set = new Set(permissions)
  if (set.has("dashboard:read")) return "/"
  if (set.has("kitchen:read")) return "/kitchen"
  if (set.has("orders:read")) return "/orders"
  if (set.has("whatsapp:read")) return "/whatsapp"
  if (set.has("products:read")) return "/products"
  if (set.has("customers:read")) return "/customers"
  if (set.has("payments:read")) return "/payments"
  if (set.has("reports:read")) return "/reports"
  return "/account"
}

export function validateOriginForMutation(req: NextRequest): void {
  const fetchSite = req.headers.get("sec-fetch-site")
  if (fetchSite === "cross-site") {
    throw new ForbiddenError("Requisição cross-site não autorizada.")
  }

  const origin = req.headers.get("origin")
  const referer = req.headers.get("referer")
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host")
  const forwardedProto = req.headers.get("x-forwarded-proto")
  const expectedProto =
    forwardedProto || (isProduction() ? "https" : "http")
  const allowedEnv = getAllowedOrigins()

  const candidate = origin || (referer ? new URL(referer).origin : null)
  if (!candidate) {
    // Allow non-browser / server-to-server requests that carry no Origin or Referer
    // only when not marked as browser fetch navigation
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      throw new ForbiddenError("Origem da requisição ausente.")
    }
    return
  }

  try {
    const originUrl = new URL(candidate)
    const normalized = originUrl.origin.replace(/\/+$/, "")
    if (allowedEnv.includes(normalized)) return
    if (host && originUrl.host === host) {
      if (!isProduction() || originUrl.protocol === `${expectedProto}:`) {
        return
      }
    }
  } catch {
    throw new ForbiddenError("Origem da requisição inválida.")
  }
  throw new ForbiddenError("Origem não autorizada para esta operação.")
}
