"use client"

import * as React from "react"
import { usePathname, useRouter } from "next/navigation"
import { apiFetch } from "@/lib/api-client"

export interface AuthUser {
  id: string
  name: string
  email: string
  isSuperAdmin: boolean
  role: string
  tenantId: string
  tenantName: string
  tenantSlug: string
  storeId: string | null
  permissions: string[]
  defaultRoute?: string
}

export interface TenantOption {
  id: string
  name: string
  slug: string
  plan: string
}

export interface LiveBadges {
  activeOrders: number
  unreadWhatsApp: number
  unreadNotifications: number
}

export interface SharedRealtimeEvent {
  id: string
  type: string
  tenantId: string
  payload: Record<string, unknown>
  timestamp: string
}

type RealtimeListener = (event: SharedRealtimeEvent) => void

interface AuthContextValue {
  user: AuthUser | null
  tenants: TenantOption[]
  badges: LiveBadges
  loading: boolean
  dbUnavailable: boolean
  realtimeConnected: boolean
  hasPermission: (permission: string) => boolean
  hasAnyPermission: (permissions: string[]) => boolean
  subscribeRealtime: (listener: RealtimeListener) => () => void
  refresh: (options?: { force?: boolean }) => Promise<AuthUser | null>
  switchTenant: (tenantId: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = React.createContext<AuthContextValue | null>(null)

const REALTIME_EVENT_TYPES = [
  "order.created",
  "order.updated",
  "order.status_changed",
  "kitchen.updated",
  "whatsapp.message",
  "whatsapp.conversation_updated",
  "payment.updated",
  "stock.updated",
  "stock.low",
  "catalog.updated",
  "customer.updated",
  "menu.updated",
  "notification.created",
]

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const [user, setUser] = React.useState<AuthUser | null>(null)
  const [tenants, setTenants] = React.useState<TenantOption[]>([])
  const [badges, setBadges] = React.useState<LiveBadges>({
    activeOrders: 0,
    unreadWhatsApp: 0,
    unreadNotifications: 0,
  })
  const [loading, setLoading] = React.useState(true)
  const [dbUnavailable, setDbUnavailable] = React.useState(false)
  const [realtimeConnected, setRealtimeConnected] = React.useState(false)
  const [tenantGeneration, setTenantGeneration] = React.useState(0)

  const listenersRef = React.useRef<Set<RealtimeListener>>(new Set())

  const isPublicPage =
    pathname.startsWith("/login") ||
    pathname.startsWith("/accept-invite") ||
    pathname.startsWith("/menu/")

  const refresh = React.useCallback(
    async (options?: { force?: boolean }): Promise<AuthUser | null> => {
      await Promise.resolve()
      if (isPublicPage && !options?.force) {
        setLoading(false)
        return null
      }
      try {
        const data = await apiFetch<{
          user: AuthUser
          tenants: TenantOption[]
          badges: LiveBadges
        }>("/api/auth/me", { skipAuthRedirect: true })
        setUser(data.user)
        setTenants(data.tenants)
        setBadges(data.badges)
        setDbUnavailable(false)
        return data.user
      } catch (err) {
        const status = (err as { status?: number })?.status
        if (status === 503) {
          setDbUnavailable(true)
        } else {
          setUser(null)
        }
        return null
      } finally {
        setLoading(false)
      }
    },
    [isPublicPage]
  )

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void refresh()
    })
    return () => {
      cancelled = true
    }
  }, [refresh])

  // Single shared SSE connection per authenticated user + active tenant
  const activeTenantId = user?.tenantId ?? null
  React.useEffect(() => {
    if (!activeTenantId || isPublicPage || typeof EventSource === "undefined") {
      return
    }

    let es: EventSource | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let closed = false
    let retryDelay = 2000

    const connect = () => {
      if (closed) return
      es = new EventSource("/api/events")

      es.addEventListener("connected", () => {
        setRealtimeConnected(true)
        retryDelay = 2000
      })

      for (const type of REALTIME_EVENT_TYPES) {
        es.addEventListener(type, (msg) => {
          try {
            const parsed = JSON.parse(
              (msg as MessageEvent).data
            ) as SharedRealtimeEvent
            for (const listener of listenersRef.current) {
              listener(parsed)
            }
          } catch {
            // ignore malformed event
          }
        })
      }

      es.onerror = () => {
        setRealtimeConnected(false)
        es?.close()
        if (!closed) {
          retryTimer = setTimeout(() => {
            if (!closed) connect()
          }, retryDelay)
          retryDelay = Math.min(30000, retryDelay * 2)
        }
      }
    }

    connect()

    return () => {
      closed = true
      setRealtimeConnected(false)
      if (retryTimer) clearTimeout(retryTimer)
      es?.close()
    }
  }, [activeTenantId, isPublicPage])

  React.useEffect(() => {
    const handler = (event: Event) => {
      const next = (event as CustomEvent<{ next?: string }>).detail?.next
      setUser(null)
      setRealtimeConnected(false)
      router.push(next ? `/login?next=${encodeURIComponent(next)}` : "/login")
    }
    window.addEventListener("profiza:unauthorized", handler)
    return () => window.removeEventListener("profiza:unauthorized", handler)
  }, [router])

  const subscribeRealtime = React.useCallback((listener: RealtimeListener) => {
    listenersRef.current.add(listener)
    return () => {
      listenersRef.current.delete(listener)
    }
  }, [])

  const hasPermission = React.useCallback(
    (permission: string) => {
      if (!user) return false
      if (user.isSuperAdmin) return true
      return user.permissions.includes(permission)
    },
    [user]
  )

  const hasAnyPermission = React.useCallback(
    (permissions: string[]) => {
      if (!user) return false
      if (user.isSuperAdmin) return true
      return permissions.some((p) => user.permissions.includes(p))
    },
    [user]
  )

  const switchTenant = React.useCallback(
    async (tenantId: string) => {
      await apiFetch("/api/auth/me", {
        method: "PATCH",
        body: JSON.stringify({ tenantId }),
      })
      await refresh({ force: true })
      setTenantGeneration((g) => g + 1)
      router.refresh()
    },
    [refresh, router]
  )

  const logout = React.useCallback(async () => {
    await apiFetch("/api/auth/logout", { method: "POST", skipAuthRedirect: true })
    setUser(null)
    setRealtimeConnected(false)
    router.push("/login")
  }, [router])

  return (
    <AuthContext.Provider
      value={{
        user,
        tenants,
        badges,
        loading,
        dbUnavailable,
        realtimeConnected: Boolean(activeTenantId && !isPublicPage && realtimeConnected),
        hasPermission,
        hasAnyPermission,
        subscribeRealtime,
        refresh,
        switchTenant,
        logout,
      }}
    >
      <React.Fragment key={isPublicPage ? "public" : `${user?.tenantId ?? "init"}-${tenantGeneration}`}>
        {children}
      </React.Fragment>
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext)
  if (!ctx) {
    throw new Error("useAuth deve ser utilizado dentro de AuthProvider")
  }
  return ctx
}
