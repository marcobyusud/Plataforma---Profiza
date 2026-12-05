"use client"

import * as React from "react"
import {
  CircleDollarSign,
  Clock3,
  Download,
  Printer,
  ShoppingBag,
  TrendingDown,
} from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import {
  ProfizaDashboardChart,
  type RevenuePoint,
} from "@/components/profiza/dashboard-chart"
import { ProfizaMetricCard } from "@/components/profiza/metric-card"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { RequirePermission } from "@/components/profiza/require-permission"
import { ORIGIN_LABELS, PAYMENT_METHOD_LABELS } from "@/components/profiza/order-card"
import { useAuth } from "@/hooks/use-auth"
import { useRealtimeEvents } from "@/hooks/use-realtime"
import { downloadAuthenticatedCsv } from "@/lib/utils/download"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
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
import { apiFetch } from "@/lib/api-client"
import { formatBRL } from "@/lib/utils/format"

interface AnalyticsData {
  period: { preset: string; label: string; from: string; to: string }
  kpis: {
    grossRevenueCents: number
    netRevenueCents: number
    revenueComparison: { change: string; trend: "up" | "down" }
    ordersCount: number
    ordersComparison: { change: string; trend: "up" | "down" }
    cancelledCount: number
    cancellationRatePct: number
    refundsCents: number
    refundRatePct: number
    feesCents: number
    avgTicketCents: number
    avgTicketComparison: { change: string; trend: "up" | "down" }
    avgPrepMinutes: number
  }
  dailySeries: RevenuePoint[]
  categories: Array<{ name: string; revenueCents: number; qty: number; sharePct: number }>
  topProducts: Array<{ name: string; revenueCents: number; qty: number }>
  channels: Array<{ channel: string; orders: number; revenueCents: number }>
  paymentMethods: Array<{ method: string; count: number; amountCents: number }>
  peakHours: Array<{ hour: string; orders: number; revenueCents: number }>
}

const PRESETS: Record<string, string> = {
  today: "Hoje",
  yesterday: "Ontem",
  "7d": "Últimos 7 dias",
  "30d": "Últimos 30 dias",
  this_month: "Este mês",
  last_month: "Mês anterior",
  custom: "Personalizado",
}

const BAR_COLORS = [
  "bg-blue-500",
  "bg-emerald-500",
  "bg-amber-500",
  "bg-violet-500",
  "bg-slate-500",
]

export default function ReportsPage() {
  const { user, hasPermission } = useAuth()
  const [preset, setPreset] = React.useState("30d")
  const [customFrom, setCustomFrom] = React.useState("")
  const [customTo, setCustomTo] = React.useState("")
  const [data, setData] = React.useState<AnalyticsData | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const loadReport = React.useCallback(async () => {
    try {
      const sp = new URLSearchParams({ preset })
      if (preset === "custom") {
        if (customFrom) sp.set("from", customFrom)
        if (customTo) sp.set("to", customTo)
      }
      const res = await apiFetch<AnalyticsData>(`/api/reports?${sp.toString()}`)
      setError(null)
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao gerar relatórios.")
    } finally {
      setLoading(false)
    }
  }, [customFrom, customTo, preset])

  React.useEffect(() => {
    if (preset !== "custom" || (customFrom && customTo)) {
      let cancelled = false
      Promise.resolve().then(() => {
        if (!cancelled) void loadReport()
      })
      return () => {
        cancelled = true
      }
    }
  }, [loadReport, preset, customFrom, customTo])

  useRealtimeEvents((ev) => {
    if (
      ev.type.startsWith("order.") ||
      ev.type === "payment.updated" ||
      ev.type === "stock.updated" ||
      ev.type === "customer.updated"
    ) {
      if (preset !== "custom" || (customFrom && customTo)) {
        void loadReport()
      }
    }
  }, Boolean(user))

  const exportCsv = () => {
    const sp = new URLSearchParams({ preset, format: "csv" })
    if (preset === "custom") {
      if (!customFrom || !customTo) {
        toast.error("Informe a data inicial e a data final para exportar.")
        return
      }
      if (customFrom > customTo) {
        toast.error("A data inicial deve ser anterior ou igual à data final.")
        return
      }
      sp.set("from", customFrom)
      sp.set("to", customTo)
    }
    void downloadAuthenticatedCsv(
      `/api/reports?${sp.toString()}`,
      `profiza-relatorio-${preset}.csv`
    )
  }

  const maxPeakOrders = Math.max(
    1,
    ...(data?.peakHours.map((h) => h.orders) ?? [1])
  )

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:h-16 sm:px-6 sm:py-0 print:hidden">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="md:hidden" />
            <div>
              <p className="text-sm font-semibold">Relatórios & Analytics</p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Indicadores gerenciais com comparação entre períodos
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={preset}
              onValueChange={(v) => setPreset(v ?? "30d")}
            >
              <SelectTrigger className="h-8 w-40">
                <SelectValue>{PRESETS[preset]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PRESETS).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {preset === "custom" && (
              <>
                <Input
                  type="date"
                  className="h-8 w-36"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                />
                <Input
                  type="date"
                  className="h-8 w-36"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                />
              </>
            )}

            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5"
              onClick={() => window.print()}
            >
              <Printer className="size-3.5" />
              <span className="hidden sm:inline">PDF / Imprimir</span>
            </Button>
            {hasPermission("reports:export") && (
              <Button size="sm" className="h-8 gap-1.5" onClick={exportCsv}>
                <Download className="size-3.5" />
                <span className="hidden sm:inline">Exportar CSV</span>
              </Button>
            )}
          </div>
        </header>

        <RequirePermission permission="reports:read">
        <main className="mx-auto w-full max-w-[1440px] space-y-4 p-4 sm:p-6">
          {error ? (
            <ProfizaErrorState description={error} onRetry={() => void loadReport()} />
          ) : (
            <>
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <ProfizaMetricCard
                  label="Receita líquida"
                  value={formatBRL(data?.kpis.netRevenueCents ?? 0)}
                  change={data?.kpis.revenueComparison.change}
                  trend={data?.kpis.revenueComparison.trend}
                  icon={CircleDollarSign}
                  loading={loading}
                />
                <ProfizaMetricCard
                  label="Ticket médio"
                  value={formatBRL(data?.kpis.avgTicketCents ?? 0)}
                  change={data?.kpis.avgTicketComparison.change}
                  trend={data?.kpis.avgTicketComparison.trend}
                  icon={ShoppingBag}
                  loading={loading}
                />
                <ProfizaMetricCard
                  label="Cancelamentos / Estorno"
                  value={`${data?.kpis.cancellationRatePct ?? 0}%`}
                  change={`Estornos: ${formatBRL(data?.kpis.refundsCents ?? 0)}`}
                  comparisonLabel={`${data?.kpis.cancelledCount ?? 0} cancelados`}
                  trend="down"
                  icon={TrendingDown}
                  loading={loading}
                />
                <ProfizaMetricCard
                  label="Tempo médio de preparo"
                  value={`${data?.kpis.avgPrepMinutes ?? 0} min`}
                  change={`${data?.kpis.ordersCount ?? 0} pedidos válidos`}
                  comparisonLabel={data?.period.label || ""}
                  trend="up"
                  icon={Clock3}
                  loading={loading}
                />
              </section>

              <section className="grid grid-cols-1 gap-4 xl:grid-cols-[1.5fr_0.5fr]">
                <Card className="rounded-[8px]">
                  <CardHeader>
                    <CardTitle>Faturamento diário ({data?.period.label})</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ProfizaDashboardChart data={data?.dailySeries ?? []} />
                  </CardContent>
                </Card>

                <Card className="rounded-[8px]">
                  <CardHeader>
                    <CardTitle>Principais categorias</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {(data?.categories ?? []).length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        Sem vendas por categoria no período.
                      </p>
                    ) : (
                      data!.categories.slice(0, 5).map((cat, idx) => (
                        <div key={cat.name}>
                          <div className="mb-1.5 flex justify-between text-xs">
                            <span className="font-medium">{cat.name}</span>
                            <span className="text-muted-foreground">
                              {cat.sharePct}% · {formatBRL(cat.revenueCents)}
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                            <div
                              className={`h-full rounded-full ${
                                BAR_COLORS[idx % BAR_COLORS.length]
                              }`}
                              style={{ width: `${cat.sharePct}%` }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </section>

              <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <Card className="rounded-[8px]">
                  <CardHeader>
                    <CardTitle className="text-sm">Canais de venda</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2.5 text-xs">
                    {(data?.channels ?? []).map((ch) => (
                      <div
                        key={ch.channel}
                        className="flex items-center justify-between rounded border p-2.5"
                      >
                        <div>
                          <p className="font-semibold">
                            {ORIGIN_LABELS[ch.channel] || ch.channel}
                          </p>
                          <p className="text-muted-foreground">{ch.orders} pedidos</p>
                        </div>
                        <span className="font-semibold">
                          {formatBRL(ch.revenueCents)}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card className="rounded-[8px]">
                  <CardHeader>
                    <CardTitle className="text-sm">Formas de pagamento</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2.5 text-xs">
                    {(data?.paymentMethods ?? []).map((pm) => (
                      <div
                        key={pm.method}
                        className="flex items-center justify-between rounded border p-2.5"
                      >
                        <div>
                          <p className="font-semibold">
                            {PAYMENT_METHOD_LABELS[pm.method] || pm.method}
                          </p>
                          <p className="text-muted-foreground">{pm.count} transações</p>
                        </div>
                        <span className="font-semibold">
                          {formatBRL(pm.amountCents)}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card className="rounded-[8px]">
                  <CardHeader>
                    <CardTitle className="text-sm">Horários de maior movimento</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    {(data?.peakHours ?? []).map((h) => (
                      <div key={h.hour} className="flex items-center gap-2">
                        <span className="w-8 font-mono text-muted-foreground">
                          {h.hour}
                        </span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{
                              width: `${Math.round((h.orders / maxPeakOrders) * 100)}%`,
                            }}
                          />
                        </div>
                        <span className="w-10 text-right font-medium">{h.orders}</span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </section>

              <Card className="overflow-hidden rounded-[8px]">
                <CardHeader>
                  <CardTitle>Produtos mais vendidos</CardTitle>
                </CardHeader>
                <CardContent className="px-0 pb-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-6">Produto</TableHead>
                        <TableHead className="text-right">Quantidade</TableHead>
                        <TableHead className="pr-6 text-right">Faturamento</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(data?.topProducts ?? []).map((p) => (
                        <TableRow key={p.name}>
                          <TableCell className="pl-6 font-medium">{p.name}</TableCell>
                          <TableCell className="text-right">{p.qty}</TableCell>
                          <TableCell className="pr-6 text-right font-semibold">
                            {formatBRL(p.revenueCents)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </>
          )}
        </main>
        </RequirePermission>
      </SidebarInset>
    </SidebarProvider>
  )
}
