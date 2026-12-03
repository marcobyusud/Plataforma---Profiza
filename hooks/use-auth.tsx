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

interface AuthContextValue {
  user: AuthUser | null
  tenants: TenantOption[]
  badges: LiveBadges
  loading: boolean
  dbUnavailable: boolean
  hasPermission: (permission: string) => boolean
  refresh: () => Promise<void>
  switchTenant: (tenantId: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = React.createContext<AuthContextValue | null>(null)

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

  const isPublicPage =
    pathname.startsWith("/login") || pathname.startsWith("/menu/")

  const refresh = React.useCallback(async () => {
    await Promise.resolve()
    if (isPublicPage) {
      setLoading(false)
      return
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
    } catch (err) {
      const status = (err as { status?: number })?.status
      if (status === 503) {
        setDbUnavailable(true)
      } else {
        setUser(null)
      }
    } finally {
      setLoading(false)
    }
  }, [isPublicPage])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void refresh()
    })
    return () => {
      cancelled = true
    }
  }, [refresh])

  React.useEffect(() => {
    const handler = (event: Event) => {
      const next = (event as CustomEvent<{ next?: string }>).detail?.next
      setUser(null)
      router.push(next ? `/login?next=${encodeURIComponent(next)}` : "/login")
    }
    window.addEventListener("profiza:unauthorized", handler)
    return () => window.removeEventListener("profiza:unauthorized", handler)
  }, [router])

  const hasPermission = React.useCallback(
    (permission: string) => {
      if (!user) return false
      if (user.isSuperAdmin) return true
      return user.permissions.includes(permission)
    },
    [user]
  )

  const switchTenant = React.useCallback(
    async (tenantId: string) => {
      await apiFetch("/api/auth/me", {
        method: "PATCH",
        body: JSON.stringify({ tenantId }),
      })
      await refresh()
      router.refresh()
    },
    [refresh, router]
  )

  const logout = React.useCallback(async () => {
    await apiFetch("/api/auth/logout", { method: "POST", skipAuthRedirect: true })
    setUser(null)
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
        hasPermission,
        refresh,
        switchTenant,
        logout,
      }}
    >
      {children}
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
