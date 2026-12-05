"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ChevronRight,
  CircleDollarSign,
  Download,
  PackageCheck,
  RefreshCcw,
  ShoppingBag,
  Users,
} from "lucide-react"
import { AppSidebar } from "@/components/layout/app-sidebar"
import {
  ProfizaDashboardChart,
  type RevenuePoint,
} from "@/components/profiza/dashboard-chart"
import { ProfizaMetricCard } from "@/components/profiza/metric-card"
import { ProfizaStatusBadge } from "@/components/profiza/status-badge"
import { ProfizaEmptyState } from "@/components/profiza/empty-state"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { RequirePermission } from "@/components/profiza/require-permission"
import type { ProfizaOrderSummary } from "@/components/profiza/order-card"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useAuth } from "@/hooks/use-auth"
import { useRealtimeEvents } from "@/hooks/use-realtime"
import { apiFetch } from "@/lib/api-client"
import { downloadAuthenticatedCsv } from "@/lib/utils/download"
import { formatBRL, formatRelativeTime, getInitials } from "@/lib/utils/format"

interface ReportResponse {
  period: { preset: string; label: string }
  kpis: {
    grossRevenueCents: number
    netRevenueCents: number
    revenueComparison: { change: string; trend: "up" | "down" }
    ordersCount: number
    ordersComparison: { change: string; trend: "up" | "down" }
    activeCustomersCount: number
    deliveredItemsCount: number
    avgTicketCents: number
  }
  dailySeries: RevenuePoint[]
  statusCounts: Record<string, number>
}

const PRESET_LABELS: Record<string, string> = {
  today: "Hoje",
  yesterday: "Ontem",
  "7d": "Últimos 7 dias",
  "30d": "Últimos 30 dias",
  this_month: "Este mês",
}

export default function Home() {
  const router = useRouter()
  const { user, hasPermission } = useAuth()
  const [preset, setPreset] = React.useState("7d")
  const [report, setReport] = React.useState<ReportResponse | null>(null)
  const [recentOrders, setRecentOrders] = React.useState<ProfizaOrderSummary[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const canReadDashboard = hasPermission("dashboard:read")
  const canReadOrders = hasPermission("orders:read")

  const loadData = React.useCallback(async () => {
    if (!canReadDashboard) {
      setLoading(false)
      return
    }
    try {
      const [rep, ord] = await Promise.all([
        apiFetch<ReportResponse>(`/api/reports?preset=${preset}&scope=dashboard`),
        canReadOrders
          ? apiFetch<{ items: ProfizaOrderSummary[] }>("/api/orders?pageSize=6").catch(
              () => ({ items: [] })
            )
          : Promise.resolve({ items: [] }),
      ])
      setError(null)
      setReport(rep)
      setRecentOrders(ord.items)
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível carregar os indicadores do painel."
      )
    } finally {
      setLoading(false)
    }
  }, [preset, canReadDashboard, canReadOrders])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadData()
    })
    return () => {
      cancelled = true
    }
  }, [loadData])

  useRealtimeEvents((ev) => {
    if (
      ev.type.startsWith("order.") ||
      ev.type === "payment.updated" ||
      ev.type === "kitchen.updated" ||
      ev.type === "stock.updated" ||
      ev.type === "stock.low" ||
      ev.type === "customer.updated" ||
      ev.type === "whatsapp.message"
    ) {
      void loadData()
    }
  }, Boolean(user))

  const [todayFormatted, setTodayFormatted] = React.useState("")
  React.useEffect(() => {
    const id = setTimeout(() => {
      setTodayFormatted(
        new Intl.DateTimeFormat("pt-BR", {
          weekday: "long",
          day: "numeric",
          month: "long",
        }).format(new Date())
      )
    }, 0)
    return () => clearTimeout(id)
  }, [])

  const statusCounts = report?.statusCounts ?? {}
  const activeStatuses = [
    {
      label: "Novo / Aguardando",
      count: (statusCounts.NEW ?? 0) + (statusCounts.AWAITING_CONFIRMATION ?? 0),
      color: "bg-blue-500",
    },
    {
      label: "Confirmado / Preparo",
      count: (statusCounts.CONFIRMED ?? 0) + (statusCounts.PREPARING ?? 0),
      color: "bg-amber-500",
    },
    { label: "Pronto", count: statusCounts.READY ?? 0, color: "bg-emerald-500" },
    {
      label: "Saiu para entrega",
      count: statusCounts.OUT_FOR_DELIVERY ?? 0,
      color: "bg-violet-500",
    },
  ]
  const totalStatusCount = Math.max(
    1,
    activeStatuses.reduce((sum, s) => sum + s.count, 0)
  )

  const handleExport = () => {
    void downloadAuthenticatedCsv(
      `/api/reports?preset=${preset}&format=csv`,
      `profiza-relatorio-${preset}.csv`
    )
  }

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between border-b bg-background/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="md:hidden" />
            <div>
              <p className="text-sm font-semibold">Visão geral</p>
              <p className="hidden text-xs capitalize text-muted-foreground sm:block">
                {todayFormatted}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Select
              value={preset}
              onValueChange={(val) => setPreset(val ?? "7d")}
            >
              <SelectTrigger className="h-9 w-36">
                <SelectValue>{PRESET_LABELS[preset] ?? preset}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PRESET_LABELS).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="icon"
              className="size-9"
              onClick={() => void loadData()}
              aria-label="Atualizar dados"
            >
              <RefreshCcw className="size-4" />
            </Button>
            {hasPermission("reports:export") && (
              <Button size="sm" className="h-9 gap-2" onClick={handleExport}>
                <Download className="size-4" />
                <span className="hidden sm:inline">Exportar relatório</span>
              </Button>
            )}
          </div>
        </header>

        <RequirePermission permission="dashboard:read">
        <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
          <section className="mb-6">
            <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">
              Dashboard · {user?.tenantName || "Profiza"}
            </p>
            <h1 className="mt-1 text-[22px] font-semibold tracking-tight">
              Olá, {user?.name?.split(" ")[0] || "equipe"}
            </h1>
          </section>

          {error ? (
            <ProfizaErrorState description={error} onRetry={() => void loadData()} />
          ) : (
            <>
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <ProfizaMetricCard
                  label="Receita bruta"
                  value={formatBRL(report?.kpis.grossRevenueCents ?? 0)}
                  change={report?.kpis.revenueComparison.change}
                  trend={report?.kpis.revenueComparison.trend}
                  icon={CircleDollarSign}
                  loading={loading}
                />
                <ProfizaMetricCard
                  label="Pedidos válidos"
                  value={String(report?.kpis.ordersCount ?? 0)}
                  change={report?.kpis.ordersComparison.change}
                  trend={report?.kpis.ordersComparison.trend}
                  icon={ShoppingBag}
                  loading={loading}
                />
                <ProfizaMetricCard
                  label="Clientes cadastrados"
                  value={String(report?.kpis.activeCustomersCount ?? 0)}
                  change={`Ticket ${formatBRL(report?.kpis.avgTicketCents ?? 0)}`}
                  comparisonLabel="médio no período"
                  trend="up"
                  icon={Users}
                  loading={loading}
                />
                <ProfizaMetricCard
                  label="Itens vendidos"
                  value={String(report?.kpis.deliveredItemsCount ?? 0)}
                  change={`Líq. ${formatBRL(report?.kpis.netRevenueCents ?? 0)}`}
                  comparisonLabel="após taxas/estornos"
                  trend="up"
                  icon={PackageCheck}
                  loading={loading}
                />
              </section>

              <section className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,0.75fr)]">
                <Card className="rounded-[8px] ring-border shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <CardHeader className="flex-row items-start justify-between">
                    <div>
                      <CardTitle>Receita</CardTitle>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Receita diária real · {report?.period.label || PRESET_LABELS[preset]}
                      </p>
                    </div>
                    {hasPermission("reports:read") && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-xs text-primary"
                        render={<Link href="/reports" />}
                      >
                        Análise completa
                      </Button>
                    )}
                  </CardHeader>
                  <CardContent>
                    {loading ? (
                      <Skeleton className="h-[260px] w-full rounded-[8px]" />
                    ) : (
                      <ProfizaDashboardChart data={report?.dailySeries ?? []} />
                    )}
                  </CardContent>
                </Card>

                <Card className="rounded-[8px] ring-border shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <CardHeader>
                    <CardTitle>Status dos pedidos</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    {loading ? (
                      <ProfizaLoadingState rows={4} />
                    ) : (
                      activeStatuses.map((row) => (
                        <div key={row.label}>
                          <div className="mb-2 flex items-center justify-between text-xs">
                            <span className="font-medium">{row.label}</span>
                            <span className="text-muted-foreground">
                              {row.count} {row.count === 1 ? "pedido" : "pedidos"}
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                            <div
                              className={`h-full rounded-full ${row.color}`}
                              style={{
                                width: `${Math.round((row.count / totalStatusCount) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </section>

              {canReadOrders && (
              <Card className="mt-4 overflow-hidden rounded-[8px] ring-border shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <CardHeader className="flex-row items-center justify-between">
                  <div>
                    <CardTitle>Pedidos recentes</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Últimas movimentações da sua operação
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1 text-primary"
                    render={<Link href="/orders" />}
                  >
                    Ver todos <ChevronRight className="size-4" />
                  </Button>
                </CardHeader>
                <CardContent className="px-0 pb-0">
                  {loading ? (
                    <div className="p-4">
                      <ProfizaLoadingState rows={4} />
                    </div>
                  ) : recentOrders.length === 0 ? (
                    <div className="p-4">
                      <ProfizaEmptyState
                        icon={ShoppingBag}
                        title="Nenhum pedido registrado ainda"
                        description="Crie um pedido manual ou compartilhe o link do E-Cardápio para começar a vender."
                      />
                    </div>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead className="pl-6">Pedido</TableHead>
                          <TableHead>Cliente</TableHead>
                          <TableHead className="hidden md:table-cell">Itens</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="hidden sm:table-cell">Horário</TableHead>
                          <TableHead className="pr-6 text-right">Total</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {recentOrders.map((order) => (
                          <TableRow
                            key={order.id}
                            className="cursor-pointer"
                            onClick={() => router.push("/orders")}
                          >
                            <TableCell className="pl-6 font-medium">
                              {order.code}
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Avatar className="size-7">
                                  <AvatarFallback className="bg-secondary text-[10px] font-semibold">
                                    {getInitials(order.customerName)}
                                  </AvatarFallback>
                                </Avatar>
                                <span className="font-medium">{order.customerName}</span>
                              </div>
                            </TableCell>
                            <TableCell className="hidden text-muted-foreground md:table-cell">
                              {order.items.reduce((s, i) => s + i.quantity, 0)} itens
                            </TableCell>
                            <TableCell>
                              <ProfizaStatusBadge status={order.status} />
                            </TableCell>
                            <TableCell className="hidden text-muted-foreground sm:table-cell">
                              {formatRelativeTime(order.createdAt)}
                            </TableCell>
                            <TableCell className="pr-6 text-right font-semibold">
                              {formatBRL(order.totalCents)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
              )}
            </>
          )}
        </main>
        </RequirePermission>
      </SidebarInset>
    </SidebarProvider>
  )
}
