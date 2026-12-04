"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import * as React from "react"
import {
  BarChart3,
  Bell,
  Building2,
  Check,
  ChefHat,
  ChevronDown,
  ChevronsUpDown,
  CreditCard,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Moon,
  Package,
  QrCode,
  Settings,
  Shield,
  ShoppingBag,
  Store,
  Sun,
  Users,
} from "lucide-react"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useAuth } from "@/hooks/use-auth"
import { useRealtimeEvents } from "@/hooks/use-realtime"
import { apiFetch } from "@/lib/api-client"
import { getInitials } from "@/lib/utils/format"
import { toast } from "sonner"

interface NotificationItem {
  id: string
  type: string
  title: string
  body: string
  link: string | null
  readAt: string | null
  createdAt: string
}

const emptySubscribe = () => () => {}

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  OWNER: "Proprietário",
  ADMIN: "Administrador",
  MANAGER: "Gerente",
  ATTENDANT: "Atendente",
  KITCHEN: "Cozinha",
  FINANCE: "Financeiro",
}

export function AppSidebar() {
  const pathname = usePathname()
  const { resolvedTheme, setTheme } = useTheme()
  const {
    user,
    tenants,
    badges,
    hasPermission,
    hasAnyPermission,
    switchTenant,
    logout,
    refresh,
  } = useAuth()

  const [notifications, setNotifications] = React.useState<NotificationItem[]>([])
  const [notifOpen, setNotifOpen] = React.useState(false)

  useRealtimeEvents(() => {
    void refresh()
  }, Boolean(user))

  const loadNotifications = React.useCallback(async () => {
    try {
      const data = await apiFetch<{ items: NotificationItem[] }>("/api/notifications")
      setNotifications(data.items)
    } catch {
      // ignore
    }
  }, [])

  const markAllRead = async () => {
    try {
      await apiFetch("/api/notifications", { method: "PATCH", body: JSON.stringify({}) })
      setNotifications((prev) =>
        prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() }))
      )
      void refresh()
    } catch {
      toast.error("Não foi possível atualizar notificações.")
    }
  }

  const primaryNav = [
    {
      title: "Visão geral",
      icon: LayoutDashboard,
      href: "/",
      permission: "dashboard:read",
    },
    {
      title: "Pedidos",
      icon: ShoppingBag,
      badge: badges.activeOrders > 0 ? String(badges.activeOrders) : undefined,
      href: "/orders",
      permission: "orders:read",
    },
    {
      title: "WhatsApp",
      icon: MessageCircle,
      badge: badges.unreadWhatsApp > 0 ? String(badges.unreadWhatsApp) : undefined,
      href: "/whatsapp",
      permission: "whatsapp:read",
    },
    {
      title: "Produtos",
      icon: Package,
      href: "/products",
      permission: "products:read",
    },
    {
      title: "Cardápio Digital",
      icon: QrCode,
      href: "/menu-management",
      permission: "menu:read",
    },
    {
      title: "Clientes",
      icon: Users,
      href: "/customers",
      permission: "customers:read",
    },
  ]

  const operationsNav = [
    {
      title: "Cozinha",
      icon: ChefHat,
      href: "/kitchen",
      permission: "kitchen:read",
    },
    {
      title: "Pagamentos",
      icon: CreditCard,
      href: "/payments",
      permission: "payments:read",
    },
    {
      title: "Relatórios",
      icon: BarChart3,
      href: "/reports",
      permission: "reports:read",
    },
    {
      title: "Administração",
      icon: Settings,
      href: "/admin",
      permissions: [
        "admin:settings",
        "admin:stores",
        "admin:users",
        "admin:roles",
        "admin:integrations",
        "admin:audit",
        "superadmin:tenants",
      ],
    },
  ]

  const visiblePrimary = user
    ? primaryNav.filter((i) => hasPermission(i.permission))
    : []
  const visibleOps = user
    ? operationsNav.filter((i) =>
        "permissions" in i && i.permissions
          ? hasAnyPermission(i.permissions)
          : hasPermission(i.permission)
      )
    : []

  const isHydrated = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  )
  const isDark = isHydrated && resolvedTheme === "dark"

  return (
    <Sidebar collapsible="icon" variant="inset" className="print:hidden">
      <SidebarHeader className="border-b border-sidebar-border px-3 py-4">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button className="flex h-10 w-full items-center gap-3 rounded-[8px] px-1 text-left transition-colors hover:bg-sidebar-accent group-data-[collapsible=icon]:justify-center" />
            }
          >
            <div className="grid size-9 shrink-0 place-items-center rounded-[8px] bg-primary text-primary-foreground shadow-sm">
              <Store className="size-[18px]" />
            </div>
            <div className="min-w-0 group-data-[collapsible=icon]:hidden">
              <p className="truncate text-sm font-semibold tracking-tight">Profiza</p>
              <p className="truncate text-xs text-muted-foreground">
                {user?.tenantName || "Carregando..."}
              </p>
            </div>
            <ChevronDown className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Empresas disponíveis</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {tenants.map((t) => (
                <DropdownMenuItem
                  key={t.id}
                  onClick={() => {
                    if (t.id !== user?.tenantId) {
                      void switchTenant(t.id)
                        .then(() =>
                          toast.success(`Ambiente alternado para ${t.name}`)
                        )
                        .catch((err) =>
                          toast.error(
                            err instanceof Error
                              ? err.message
                              : "Não foi possível alternar o ambiente."
                          )
                        )
                    }
                  }}
                >
                  <Building2 className="size-4 text-muted-foreground" />
                  <span className="flex-1 truncate">{t.name}</span>
                  {t.id === user?.tenantId && <Check className="size-4 text-primary" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarHeader>

      <SidebarContent className="px-2 py-3">
        <SidebarGroup>
          <SidebarGroupLabel>Área de trabalho</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {visiblePrimary.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton
                    render={<Link href={item.href} />}
                    isActive={
                      item.href === "/"
                        ? pathname === "/"
                        : pathname.startsWith(item.href)
                    }
                    tooltip={item.title}
                    className="h-9"
                  >
                    <item.icon />
                    <span>{item.title}</span>
                    {item.badge && (
                      <Badge
                        variant="secondary"
                        className="ml-auto h-5 min-w-5 justify-center px-1.5 text-[10px]"
                      >
                        {item.badge}
                      </Badge>
                    )}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {visibleOps.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>Operações</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {visibleOps.map((item) => (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      render={<Link href={item.href} />}
                      isActive={pathname.startsWith(item.href)}
                      tooltip={item.title}
                      className="h-9"
                    >
                      <item.icon />
                      <span>{item.title}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border p-2">
        <div className="mb-1 flex items-center gap-1 group-data-[collapsible=icon]:flex-col">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 flex-1 justify-start px-2 group-data-[collapsible=icon]:justify-center"
            onClick={() => setTheme(isDark ? "light" : "dark")}
            aria-label={isDark ? "Ativar tema claro" : "Ativar tema escuro"}
          >
            {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            <span className="group-data-[collapsible=icon]:hidden">
              {isDark ? "Tema claro" : "Tema escuro"}
            </span>
          </Button>

          <Popover
            open={notifOpen}
            onOpenChange={(o) => {
              setNotifOpen(o)
              if (o) void loadNotifications()
            }}
          >
            <PopoverTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative size-8 shrink-0"
                  aria-label="Notificações"
                />
              }
            >
              <Bell className="size-4" />
              {badges.unreadNotifications > 0 && (
                <span className="absolute right-1 top-1 size-2 rounded-full bg-destructive" />
              )}
            </PopoverTrigger>
            <PopoverContent align="end" side="right" className="w-80 p-0">
              <div className="flex items-center justify-between border-b px-3 py-2.5">
                <p className="text-xs font-semibold">Notificações</p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={markAllRead}
                >
                  Marcar lidas
                </Button>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y">
                {notifications.length === 0 ? (
                  <p className="p-4 text-center text-xs text-muted-foreground">
                    Nenhuma notificação recente.
                  </p>
                ) : (
                  notifications.map((n) => (
                    <Link
                      key={n.id}
                      href={n.link || "/"}
                      onClick={() => setNotifOpen(false)}
                      className={`block px-3 py-2.5 text-xs transition-colors hover:bg-muted/60 ${
                        !n.readAt ? "bg-primary/5" : ""
                      }`}
                    >
                      <p className="font-medium text-foreground">{n.title}</p>
                      <p className="mt-0.5 text-muted-foreground">{n.body}</p>
                    </Link>
                  ))
                )}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<SidebarMenuButton className="h-12 px-2" />}
              >
                <Avatar className="size-8">
                  <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
                    {getInitials(user?.name || "PF")}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">
                  <p className="truncate text-sm font-medium">
                    {user?.name || "Visitante"}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {user ? ROLE_LABELS[user.role] || user.role : "Não autenticado"}
                  </p>
                </div>
                <ChevronsUpDown className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top" className="w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="font-normal">
                    <p className="text-xs font-medium">{user?.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {user?.email}
                    </p>
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href="/account" />}>
                  <Shield className="size-4" />
                  Minha conta e sessões
                </DropdownMenuItem>
                {hasAnyPermission([
                  "admin:settings",
                  "admin:stores",
                  "admin:users",
                  "admin:integrations",
                  "admin:audit",
                ]) && (
                  <DropdownMenuItem render={<Link href="/admin" />}>
                    <Settings className="size-4" />
                    Administração
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => void logout()}
                >
                  <LogOut className="size-4" />
                  Sair da conta
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
      <SidebarTrigger className="absolute right-[-14px] top-[68px] z-20 size-7 rounded-full border bg-background shadow-sm" />
    </Sidebar>
  )
}
