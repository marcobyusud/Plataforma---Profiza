"use client"

import * as React from "react"
import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  Clock3,
  History,
  Maximize2,
  Minimize2,
  Printer,
  RefreshCcw,
  Store,
  Volume2,
  VolumeX,
} from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import {
  ORIGIN_LABELS,
  PAYMENT_METHOD_LABELS,
  type ProfizaOrderSummary,
} from "@/components/profiza/order-card"
import { ProfizaStatusBadge } from "@/components/profiza/status-badge"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { RequirePermission } from "@/components/profiza/require-permission"
import { printOrderTicket } from "@/components/profiza/print-ticket"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { useAuth } from "@/hooks/use-auth"
import { useRealtimeEvents } from "@/hooks/use-realtime"
import { apiFetch } from "@/lib/api-client"
import { formatTimeBR } from "@/lib/utils/format"

const DELAY_THRESHOLD_MINUTES = 20

let sharedAudioCtx: AudioContext | null = null

function playNewOrderChime() {
  if (typeof window === "undefined") return
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!AudioCtx) return
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      sharedAudioCtx = new AudioCtx()
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume()
    }
    const ctx = sharedAudioCtx
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = "sine"
    osc.frequency.setValueAtTime(880, ctx.currentTime)
    osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.12)
    gain.gain.setValueAtTime(0.15, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.42)
  } catch {
    // audio autoplay blocked until interaction
  }
}

function OrderElapsedBadge({ createdAt }: { createdAt: string }) {
  const [nowMs, setNowMs] = React.useState(0)
  React.useEffect(() => {
    const boot = setTimeout(() => setNowMs(Date.now()), 0)
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => {
      clearTimeout(boot)
      clearInterval(id)
    }
  }, [])
  const elapsed = formatElapsed(createdAt, nowMs)
  const isDelayed = elapsed.minutes >= DELAY_THRESHOLD_MINUTES
  return (
    <Badge
      variant="outline"
      className={
        isDelayed
          ? "gap-1 border-red-300 bg-red-50 font-mono text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300"
          : "font-mono"
      }
    >
      {isDelayed && <AlertTriangle className="size-3" />}
      {elapsed.text}
    </Badge>
  )
}

function formatElapsed(iso: string, nowMs: number): { text: string; minutes: number } {
  if (!nowMs) return { text: "00:00", minutes: 0 }
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000))
  const mins = Math.floor(diffSec / 60)
  const secs = diffSec % 60
  return {
    text: `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`,
    minutes: mins,
  }
}

export default function KitchenPage() {
  const { user, hasPermission } = useAuth()
  const [activeOrders, setActiveOrders] = React.useState<ProfizaOrderSummary[]>([])
  const [historyOrders, setHistoryOrders] = React.useState<ProfizaOrderSummary[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [soundEnabled, setSoundEnabled] = React.useState(true)
  const [isFullscreen, setIsFullscreen] = React.useState(false)
  const [sortByPriority, setSortByPriority] = React.useState(true)

  const loadQueue = React.useCallback(async () => {
    try {
      const data = await apiFetch<{
        active: ProfizaOrderSummary[]
        history: ProfizaOrderSummary[]
      }>("/api/kitchen")
      setError(null)
      setActiveOrders(data.active)
      setHistoryOrders(data.history)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao sincronizar cozinha.")
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadQueue()
    })
    return () => {
      cancelled = true
    }
  }, [loadQueue])

  React.useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener("fullscreenchange", onFsChange)
    return () => document.removeEventListener("fullscreenchange", onFsChange)
  }, [])

  const { connected } = useRealtimeEvents((ev) => {
    if (ev.type === "order.created") {
      if (soundEnabled) playNewOrderChime()
      toast.info("Novo pedido na fila da cozinha!")
      void loadQueue()
    } else if (
      ev.type === "kitchen.updated" ||
      ev.type === "order.status_changed" ||
      ev.type === "order.updated" ||
      ev.type === "payment.updated" ||
      ev.type === "stock.updated"
    ) {
      void loadQueue()
    }
  }, Boolean(user))

  const toggleFullscreen = async () => {
    if (typeof document === "undefined") return
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen()
        setIsFullscreen(true)
      } else {
        await document.exitFullscreen()
        setIsFullscreen(false)
      }
    } catch {
      toast.error("Modo tela cheia não suportado neste navegador.")
    }
  }

  const advanceOrder = async (order: ProfizaOrderSummary, toStatus: string) => {
    try {
      const res = await apiFetch<{
        order?: {
          deductedIngredients?: Array<{ name: string; consumedQty: number; unit: string }>
        }
      }>(`/api/orders/${order.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ toStatus, reason: "Atualizado no KDS Cozinha" }),
      })
      const deductedCount = res.order?.deductedIngredients?.length ?? 0
      toast.success(
        deductedCount > 0
          ? `Pedido ${order.code} em preparo · ${deductedCount} insumos retirados do estoque!`
          : `Pedido ${order.code} atualizado!`
      )
      await loadQueue()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao atualizar comanda.")
    }
  }

  const sortOrders = (list: ProfizaOrderSummary[]) => {
    const copy = [...list]
    if (sortByPriority) {
      copy.sort((a, b) => {
        if ((b.priority ?? 0) !== (a.priority ?? 0)) {
          return (b.priority ?? 0) - (a.priority ?? 0)
        }
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      })
    } else {
      copy.sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      )
    }
    return copy
  }

  const columns = [
    {
      key: "incoming",
      title: "Novos / Confirmados",
      color: "border-t-blue-500",
      orders: sortOrders(
        activeOrders.filter((o) => o.status === "NEW" || o.status === "CONFIRMED")
      ),
      nextStatus: "PREPARING",
      nextLabel: "Iniciar preparo",
    },
    {
      key: "preparing",
      title: "Em preparo",
      color: "border-t-amber-500",
      orders: sortOrders(activeOrders.filter((o) => o.status === "PREPARING")),
      nextStatus: "READY",
      nextLabel: "Marcar pronto",
    },
    {
      key: "ready",
      title: "Pronto",
      color: "border-t-emerald-500",
      orders: sortOrders(activeOrders.filter((o) => o.status === "READY")),
      nextStatus: "COMPLETED",
      nextLabel: "Concluir / Arquivar",
    },
  ]

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <header className="flex h-16 items-center justify-between border-b bg-card px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <SidebarTrigger className="md:hidden" />
            <div className="grid size-9 place-items-center rounded-[8px] bg-primary text-primary-foreground">
              <Store className="size-4" />
            </div>
            <div>
              <p className="text-sm font-semibold">Painel da cozinha (KDS)</p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                {user?.tenantName || "Profiza"} · Fila ao vivo
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Badge
              variant="outline"
              className={
                connected
                  ? "gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "gap-1.5 border-amber-200 bg-amber-50 text-amber-700"
              }
            >
              <span
                className={`size-2 rounded-full ${
                  connected ? "bg-emerald-500" : "animate-pulse bg-amber-500"
                }`}
              />
              {connected ? "Cozinha online" : "Sincronizando..."}
            </Badge>

            <Button
              variant="outline"
              size="sm"
              className="hidden h-8 text-xs sm:inline-flex"
              onClick={() => setSortByPriority((v) => !v)}
            >
              {sortByPriority ? "Ordem: Prioridade" : "Ordem: Chegada"}
            </Button>

            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => setSoundEnabled((v) => !v)}
              aria-label={soundEnabled ? "Silenciar alertas" : "Ativar som"}
            >
              {soundEnabled ? (
                <Volume2 className="size-4" />
              ) : (
                <VolumeX className="size-4 text-muted-foreground" />
              )}
            </Button>

            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => void toggleFullscreen()}
              aria-label="Alternar tela cheia"
            >
              {isFullscreen ? (
                <Minimize2 className="size-4" />
              ) : (
                <Maximize2 className="size-4" />
              )}
            </Button>

            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => void loadQueue()}
              aria-label="Recarregar fila"
            >
              <RefreshCcw className="size-4" />
            </Button>
          </div>
        </header>

        <RequirePermission permission="kitchen:read">
        <div className="p-4 sm:p-6">
          {error ? (
            <ProfizaErrorState description={error} onRetry={() => void loadQueue()} />
          ) : loading ? (
            <ProfizaLoadingState rows={4} />
          ) : (
            <Tabs defaultValue="active">
              <TabsList className="mb-4">
                <TabsTrigger value="active" className="gap-1.5">
                  <ChefHat className="size-3.5" />
                  Fila ativa ({activeOrders.length})
                </TabsTrigger>
                <TabsTrigger value="history" className="gap-1.5">
                  <History className="size-3.5" />
                  Concluídos hoje ({historyOrders.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="active" className="overflow-x-auto">
                <div className="grid min-w-[760px] grid-cols-3 gap-4">
                  {columns.map((col) => (
                    <section key={col.key}>
                      <div className="mb-3 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <ChefHat className="size-4 text-muted-foreground" />
                          <h2 className="text-sm font-semibold">{col.title}</h2>
                        </div>
                        <Badge variant="secondary">{col.orders.length}</Badge>
                      </div>

                      <div className="space-y-3">
                        {col.orders.length === 0 ? (
                          <Card className="border-dashed">
                            <CardContent className="py-8 text-center text-xs text-muted-foreground">
                              Nenhum pedido nesta etapa.
                            </CardContent>
                          </Card>
                        ) : (
                          col.orders.map((order) => (
                            <Card
                              key={order.id}
                              className={`rounded-[8px] border-t-4 ${col.color}`}
                            >
                                <CardHeader className="flex-row items-start justify-between gap-2 pb-2">
                                  <div>
                                    <div className="flex items-center gap-2">
                                      <CardTitle className="text-base">
                                        {order.code}
                                      </CardTitle>
                                      <Badge variant="secondary" className="text-[10px]">
                                        {ORIGIN_LABELS[order.origin] || order.origin}
                                      </Badge>
                                    </div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                      {order.customerName}
                                    </p>
                                  </div>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-7"
                                    onClick={() =>
                                      printOrderTicket(
                                        order,
                                        "kitchen",
                                        user?.tenantName
                                      )
                                    }
                                    aria-label="Imprimir comanda"
                                  >
                                    <Printer className="size-4" />
                                  </Button>
                                </CardHeader>

                                <CardContent className="space-y-3">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                                      <Clock3 className="size-3.5" />
                                      Entrada {formatTimeBR(order.createdAt)} ·{" "}
                                      {order.fulfillmentType === "PICKUP"
                                        ? "Retirada"
                                        : "Entrega"}
                                    </span>
                                    <OrderElapsedBadge createdAt={order.createdAt} />
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge
                                      variant="outline"
                                      className={
                                        order.paymentStatus === "PAID"
                                          ? "border-emerald-200 bg-emerald-50 text-[10px] text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
                                          : "border-amber-200 bg-amber-50 text-[10px] text-amber-700 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300"
                                      }
                                    >
                                      {order.paymentStatus === "PAID" ? "Pago" : "A pagar"} ·{" "}
                                      {PAYMENT_METHOD_LABELS[order.paymentMethod] ||
                                        order.paymentMethod}
                                    </Badge>
                                    {order.ingredientsDeductedAt && (
                                      <Badge
                                        variant="outline"
                                        className="border-sky-200 bg-sky-50 text-[10px] text-sky-700 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-300"
                                      >
                                        Insumos baixados
                                      </Badge>
                                    )}
                                  </div>

                                  <div className="space-y-2 border-y py-2.5">
                                    {order.items.map((item) => (
                                      <div key={item.id}>
                                        <p className="text-sm font-semibold">
                                          {item.quantity}x {item.productName}
                                          {item.variantName
                                            ? ` (${item.variantName})`
                                            : ""}
                                        </p>
                                        {item.modifiers &&
                                          item.modifiers.length > 0 && (
                                            <p className="pl-3 text-xs text-muted-foreground">
                                              +{" "}
                                              {item.modifiers
                                                .map((m) => m.name)
                                                .join(", ")}
                                            </p>
                                          )}
                                        {item.observations && (
                                          <p className="mt-0.5 rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                                            Obs.: {item.observations}
                                          </p>
                                        )}
                                      </div>
                                    ))}
                                  </div>

                                  {order.recipeIngredients &&
                                    order.recipeIngredients.length > 0 && (
                                      <div className="rounded bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                                        <span className="font-semibold text-foreground">
                                          {order.ingredientsDeductedAt
                                            ? "Insumos utilizados: "
                                            : "Insumos da receita: "}
                                        </span>
                                        {order.recipeIngredients
                                          .map(
                                            (r) =>
                                              `${r.quantity} ${r.unitLabel} ${r.name}`
                                          )
                                          .join(" · ")}
                                      </div>
                                    )}

                                  {order.notes && (
                                    <p className="rounded bg-blue-50 px-2 py-1 text-xs text-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
                                      <strong>Nota:</strong> {order.notes}
                                    </p>
                                  )}

                                  {hasPermission("kitchen:operate") && (
                                    <div className="flex gap-2">
                                      {col.key === "ready" &&
                                      order.fulfillmentType === "DELIVERY" ? (
                                        <>
                                          <Button
                                            size="sm"
                                            className="h-9 flex-1 gap-1.5"
                                            onClick={() =>
                                              void advanceOrder(
                                                order,
                                                "OUT_FOR_DELIVERY"
                                              )
                                            }
                                          >
                                            <CheckCircle2 className="size-4" />
                                            Saiu para entrega
                                          </Button>
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-9"
                                            onClick={() =>
                                              void advanceOrder(order, "COMPLETED")
                                            }
                                          >
                                            Concluir
                                          </Button>
                                        </>
                                      ) : (
                                        <Button
                                          size="sm"
                                          className="h-9 flex-1 gap-1.5"
                                          onClick={() =>
                                            void advanceOrder(order, col.nextStatus)
                                          }
                                        >
                                          <CheckCircle2 className="size-4" />
                                          {col.nextLabel}
                                        </Button>
                                      )}
                                    </div>
                                  )}
                                </CardContent>
                              </Card>
                            ))
                        )}
                      </div>
                    </section>
                  ))}
                </div>
              </TabsContent>

              <TabsContent value="history">
                {historyOrders.length === 0 ? (
                  <Card className="border-dashed">
                    <CardContent className="py-10 text-center text-xs text-muted-foreground">
                      Nenhum pedido concluído nas últimas 12 horas.
                    </CardContent>
                  </Card>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {historyOrders.map((order) => (
                      <Card key={order.id} className="rounded-[8px]">
                        <CardHeader className="flex-row items-center justify-between pb-2">
                          <CardTitle className="text-sm">{order.code}</CardTitle>
                          <ProfizaStatusBadge status={order.status} />
                        </CardHeader>
                        <CardContent className="space-y-1 text-xs text-muted-foreground">
                          <p className="font-medium text-foreground">
                            {order.customerName}
                          </p>
                          <p>
                            {order.items
                              .map((i) => `${i.quantity}x ${i.productName}`)
                              .join(" · ")}
                          </p>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </TabsContent>
            </Tabs>
          )}
        </div>
        </RequirePermission>
      </SidebarInset>
    </SidebarProvider>
  )
}
