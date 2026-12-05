"use client"

import * as React from "react"
import {
  CheckCircle2,
  ChefHat,
  CreditCard,
  Download,
  Filter,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  ShoppingBag,
  Trash2,
  XCircle,
} from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import {
  ORIGIN_LABELS,
  PAYMENT_METHOD_LABELS,
  ProfizaOrderCard,
  type ProfizaOrderSummary,
} from "@/components/profiza/order-card"
import { ProfizaOrderTable } from "@/components/profiza/order-table"
import { ProfizaStatusBadge } from "@/components/profiza/status-badge"
import { ProfizaEmptyState } from "@/components/profiza/empty-state"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { ProfizaPagination } from "@/components/profiza/pagination"
import { RequirePermission } from "@/components/profiza/require-permission"
import { useDebounce } from "@/hooks/use-debounce"
import { downloadAuthenticatedCsv } from "@/lib/utils/download"
import { ProfizaConfirmationDialog } from "@/components/profiza/confirmation-dialog"
import { printOrderTicket } from "@/components/profiza/print-ticket"
import type { ProfizaProductItem } from "@/components/profiza/product-card"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { useAuth } from "@/hooks/use-auth"
import { useRealtimeEvents } from "@/hooks/use-realtime"
import { apiFetch } from "@/lib/api-client"
import { formatBRL, formatDateTimeBR, parseBRLToCents } from "@/lib/utils/format"

const STATUS_LABELS: Record<string, string> = {
  ALL: "Todos",
  NEW: "Novo",
  AWAITING_CONFIRMATION: "Aguardando confirmação",
  CONFIRMED: "Confirmado",
  PREPARING: "Em preparo",
  READY: "Pronto",
  OUT_FOR_DELIVERY: "Saiu para entrega",
  COMPLETED: "Concluído",
  CANCELLED: "Cancelado",
}

const NEXT_STATUS_ACTIONS: Record<string, Array<{ to: string; label: string }>> = {
  NEW: [
    { to: "CONFIRMED", label: "Confirmar pedido" },
    { to: "PREPARING", label: "Enviar para preparo" },
  ],
  AWAITING_CONFIRMATION: [{ to: "CONFIRMED", label: "Confirmar pedido" }],
  CONFIRMED: [{ to: "PREPARING", label: "Iniciar preparo" }],
  PREPARING: [{ to: "READY", label: "Marcar como pronto" }],
  READY: [
    { to: "OUT_FOR_DELIVERY", label: "Saiu para entrega" },
    { to: "COMPLETED", label: "Concluir (retirada)" },
  ],
  OUT_FOR_DELIVERY: [{ to: "COMPLETED", label: "Marcar como concluído" }],
}

export default function OrdersPage() {
  const { user, hasPermission } = useAuth()
  const [orders, setOrders] = React.useState<ProfizaOrderSummary[]>([])
  const [counts, setCounts] = React.useState<Record<string, number>>({})
  const [pagination, setPagination] = React.useState({
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 1,
  })
  const [search, setSearch] = React.useState("")
  const debouncedSearch = useDebounce(search, 300)
  const [statusFilter, setStatusFilter] = React.useState("ALL")
  const [originFilter, setOriginFilter] = React.useState("ALL")
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const [selectedOrder, setSelectedOrder] =
    React.useState<ProfizaOrderSummary | null>(null)
  const [payingOrder, setPayingOrder] = React.useState(false)
  const [payMethodChoice, setPayMethodChoice] = React.useState("PIX")
  const [payNote, setPayNote] = React.useState("")
  const [createOpen, setCreateOpen] = React.useState(false)
  const [products, setProducts] = React.useState<ProfizaProductItem[]>([])
  const [saving, setSaving] = React.useState(false)

  // New order form
  const [customerName, setCustomerName] = React.useState("")
  const [customerPhone, setCustomerPhone] = React.useState("")
  const [origin, setOrigin] = React.useState("POS")
  const [fulfillmentType, setFulfillmentType] = React.useState("DELIVERY")
  const [paymentMethod, setPaymentMethod] = React.useState("PIX")
  const [deliveryStreet, setDeliveryStreet] = React.useState("")
  const [deliveryNumber, setDeliveryNumber] = React.useState("")
  const [deliveryNeighborhood, setDeliveryNeighborhood] = React.useState("")
  const [discountInput, setDiscountInput] = React.useState("")
  const [notes, setNotes] = React.useState("")
  const [draftItems, setDraftItems] = React.useState<
    Array<{ productId: string; quantity: number; observations: string }>
  >([])

  const loadOrders = React.useCallback(
    async (page = pagination.page) => {
      try {
        const sp = new URLSearchParams({
          page: String(page),
          pageSize: "20",
          status: statusFilter,
          origin: originFilter,
        })
        if (debouncedSearch.trim()) sp.set("search", debouncedSearch.trim())

        const data = await apiFetch<{
          items: ProfizaOrderSummary[]
          countsByStatus: Record<string, number>
          pagination: typeof pagination
        }>(`/api/orders?${sp.toString()}`)

        setError(null)
        setOrders(data.items)
        setCounts(data.countsByStatus)
        setPagination(data.pagination)
        setSelectedOrder((curr) =>
          curr ? data.items.find((i) => i.id === curr.id) ?? curr : null
        )
      } catch (err) {
        setError(err instanceof Error ? err.message : "Erro ao carregar pedidos.")
      } finally {
        setLoading(false)
      }
    },
    [originFilter, pagination.page, debouncedSearch, statusFilter]
  )

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadOrders(1)
    })
    return () => {
      cancelled = true
    }
  }, [statusFilter, originFilter, debouncedSearch]) // eslint-disable-line react-hooks/exhaustive-deps

  const refreshSelectedOrder = React.useCallback(async (orderId: string) => {
    try {
      const res = await apiFetch<{ order: ProfizaOrderSummary }>(
        `/api/orders/${orderId}`
      )
      setSelectedOrder((curr) => (curr?.id === orderId ? res.order : curr))
    } catch {
      // ignore if deleted or unavailable
    }
  }, [])

  useRealtimeEvents((ev) => {
    if (
      ev.type.startsWith("order.") ||
      ev.type === "payment.updated" ||
      ev.type === "kitchen.updated"
    ) {
      void loadOrders(pagination.page)
      if (selectedOrder) {
        void refreshSelectedOrder(selectedOrder.id)
      }
    }
  }, Boolean(user))

  const openOrderDetails = React.useCallback((order: ProfizaOrderSummary) => {
    setSelectedOrder(order)
    const normalized =
      order.paymentMethod === "ON_DELIVERY" ||
      order.paymentMethod === "ON_PICKUP"
        ? "PIX"
        : order.paymentMethod
    setPayMethodChoice(normalized)
    setPayNote("")
  }, [])

  const handlePayOrder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedOrder) return
    setPayingOrder(true)
    try {
      const res = await apiFetch<{ order: ProfizaOrderSummary }>(
        `/api/orders/${selectedOrder.id}/pay`,
        {
          method: "POST",
          body: JSON.stringify({
            method: payMethodChoice,
            note: payNote.trim() || null,
          }),
        }
      )
      toast.success(
        `Pagamento de ${selectedOrder.code} registrado (${PAYMENT_METHOD_LABELS[payMethodChoice] || payMethodChoice})!`
      )
      setSelectedOrder(res.order)
      setPayNote("")
      await loadOrders(pagination.page)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao registrar pagamento.")
    } finally {
      setPayingOrder(false)
    }
  }

  const openCreateDialog = async () => {
    setCreateOpen(true)
    try {
      const res = await apiFetch<{ items: ProfizaProductItem[] }>(
        "/api/products?available=true&pageSize=100"
      )
      setProducts(res.items)
      if (res.items.length > 0 && draftItems.length === 0) {
        setDraftItems([{ productId: res.items[0].id, quantity: 1, observations: "" }])
      }
    } catch {
      toast.error("Não foi possível carregar o catálogo de produtos.")
    }
  }

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (draftItems.length === 0) {
      toast.error("Adicione pelo menos um item.")
      return
    }
    setSaving(true)
    try {
      const res = await apiFetch<{ order: ProfizaOrderSummary }>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          customerName,
          customerPhone: customerPhone || null,
          origin,
          fulfillmentType,
          paymentMethod,
          discountCents: parseBRLToCents(discountInput),
          notes: notes || null,
          deliveryAddress:
            fulfillmentType === "DELIVERY" && deliveryStreet
              ? {
                  street: deliveryStreet,
                  number: deliveryNumber,
                  neighborhood: deliveryNeighborhood,
                }
              : null,
          items: draftItems.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            observations: i.observations || null,
          })),
        }),
      })
      toast.success(`Pedido ${res.order.code} criado com sucesso!`)
      setCreateOpen(false)
      setCustomerName("")
      setCustomerPhone("")
      setNotes("")
      setDiscountInput("")
      setDeliveryStreet("")
      setDeliveryNumber("")
      setDeliveryNeighborhood("")
      setDraftItems(
        products[0] ? [{ productId: products[0].id, quantity: 1, observations: "" }] : []
      )
      await loadOrders(1)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao criar pedido.")
    } finally {
      setSaving(false)
    }
  }

  const handleStatusTransition = async (
    orderId: string,
    toStatus: string,
    opts?: { reason?: string; reopen?: boolean }
  ) => {
    try {
      const res = await apiFetch<{
        order: ProfizaOrderSummary & {
          deductedIngredients?: Array<{ name: string; consumedQty: number; unit: string }>
        }
      }>(`/api/orders/${orderId}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          toStatus,
          reason: opts?.reason || null,
          reopen: opts?.reopen || false,
        }),
      })
      setSelectedOrder(res.order)
      const deducted = res.order.deductedIngredients?.length ?? 0
      toast.success(
        deducted > 0
          ? `Pedido em preparo · ${deducted} insumos baixados do estoque!`
          : `Status atualizado para ${STATUS_LABELS[toStatus] || toStatus}.`
      )
      await loadOrders(pagination.page)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transição não permitida.")
    }
  }

  const handleDeleteOrder = async (orderId: string) => {
    try {
      await apiFetch(`/api/orders/${orderId}`, { method: "DELETE" })
      toast.success("Pedido removido.")
      setSelectedOrder(null)
      await loadOrders(pagination.page)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível excluir.")
    }
  }

  const draftSubtotal = draftItems.reduce((sum, item) => {
    const p = products.find((pr) => pr.id === item.productId)
    return sum + (p ? p.effectivePriceCents * item.quantity : 0)
  }, 0)
  const rawDiscountCents = parseBRLToCents(discountInput)
  const draftDiscountCents = Math.min(draftSubtotal, rawDiscountCents)
  const draftTotal = Math.max(0, draftSubtotal - draftDiscountCents)

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <header className="flex h-16 items-center justify-between border-b px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="md:hidden" />
            <div>
              <p className="text-sm font-semibold">Pedidos</p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Gestão operacional completa em tempo real
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            {hasPermission("reports:export") && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const sp = new URLSearchParams({
                    format: "csv",
                    status: statusFilter,
                    origin: originFilter,
                  })
                  if (debouncedSearch.trim()) sp.set("search", debouncedSearch.trim())
                  void downloadAuthenticatedCsv(
                    `/api/orders?${sp.toString()}`,
                    "profiza-pedidos.csv"
                  )
                }}
              >
                <Download className="size-4" />
                <span className="hidden sm:inline">Exportar</span>
              </Button>
            )}
            {hasPermission("orders:create") && (
              <Button size="sm" onClick={() => void openCreateDialog()}>
                <Plus className="size-4" />
                <span className="hidden sm:inline">Novo pedido</span>
              </Button>
            )}
          </div>
        </header>

        <RequirePermission permission="orders:read">
        <main className="mx-auto w-full max-w-[1440px] space-y-4 p-4 sm:p-6">
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ["Novo", counts.NEW ?? 0, "text-blue-600"],
              [
                "Confirmado / Preparo",
                (counts.CONFIRMED ?? 0) + (counts.PREPARING ?? 0),
                "text-amber-600",
              ],
              ["Pronto", counts.READY ?? 0, "text-emerald-600"],
              ["Em entrega", counts.OUT_FOR_DELIVERY ?? 0, "text-violet-600"],
            ].map(([label, value, color]) => (
              <Card key={String(label)} className="rounded-[8px]">
                <CardContent className="py-4">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className={`mt-1 text-2xl font-semibold ${color}`}>{value}</p>
                </CardContent>
              </Card>
            ))}
          </section>

          {error ? (
            <ProfizaErrorState
              description={error}
              onRetry={() => void loadOrders(pagination.page)}
            />
          ) : (
            <Card className="overflow-hidden rounded-[8px]">
              <CardHeader className="flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <CardTitle>Todos os pedidos</CardTitle>
                <div className="flex flex-wrap gap-2">
                  <div className="relative flex-1 sm:flex-none">
                    <Filter className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="h-8 w-full pl-8 sm:w-44"
                      placeholder="Buscar código ou cliente"
                    />
                  </div>
                  <Select
                    value={statusFilter}
                    onValueChange={(v) => setStatusFilter(v ?? "ALL")}
                  >
                    <SelectTrigger className="h-8 w-36">
                      <SelectValue>{STATUS_LABELS[statusFilter]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(STATUS_LABELS).map(([k, v]) => (
                        <SelectItem key={k} value={k}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={originFilter}
                    onValueChange={(v) => setOriginFilter(v ?? "ALL")}
                  >
                    <SelectTrigger className="h-8 w-32">
                      <SelectValue>
                        {originFilter === "ALL"
                          ? "Todos canais"
                          : ORIGIN_LABELS[originFilter] || originFilter}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos canais</SelectItem>
                      {Object.entries(ORIGIN_LABELS).map(([k, v]) => (
                        <SelectItem key={k} value={k}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>

              <CardContent className="px-0 pb-0">
                {loading ? (
                  <div className="p-4">
                    <ProfizaLoadingState rows={5} />
                  </div>
                ) : orders.length === 0 ? (
                  <div className="p-4">
                    <ProfizaEmptyState
                      icon={ShoppingBag}
                      title="Nenhum pedido encontrado"
                      description="Ajuste os filtros ou crie um novo pedido."
                      actionLabel={
                        hasPermission("orders:create") ? "Novo pedido" : undefined
                      }
                      onAction={
                        hasPermission("orders:create")
                          ? () => void openCreateDialog()
                          : undefined
                      }
                    />
                  </div>
                ) : (
                  <>
                    <div className="hidden md:block">
                      <ProfizaOrderTable
                        orders={orders}
                        onSelect={openOrderDetails}
                        onPrint={(o) =>
                          printOrderTicket(o, "kitchen", user?.tenantName)
                        }
                      />
                    </div>
                    <div className="grid gap-3 p-4 md:hidden">
                      {orders.map((order) => (
                        <ProfizaOrderCard
                          key={order.id}
                          order={order}
                          onSelect={openOrderDetails}
                          onPrint={(o) =>
                            printOrderTicket(o, "kitchen", user?.tenantName)
                          }
                        />
                      ))}
                    </div>
                    <ProfizaPagination
                      page={pagination.page}
                      totalPages={pagination.totalPages}
                      total={pagination.total}
                      onPageChange={(p) => void loadOrders(p)}
                    />
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </main>
        </RequirePermission>

        {/* Create Order Dialog */}
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>Novo pedido</DialogTitle>
              <DialogDescription>
                Os valores e a baixa de estoque são validados automaticamente no servidor.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-4" onSubmit={handleCreateOrder}>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium">Cliente *</label>
                  <Input
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Nome do cliente"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Telefone</label>
                  <Input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="+55 11 99999-0000"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">Canal</label>
                  <Select value={origin} onValueChange={(v) => setOrigin(v ?? "POS")}>
                    <SelectTrigger className="w-full">
                      <SelectValue>{ORIGIN_LABELS[origin]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(ORIGIN_LABELS).map(([k, v]) => (
                        <SelectItem key={k} value={k}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Entrega</label>
                  <Select
                    value={fulfillmentType}
                    onValueChange={(v) => setFulfillmentType(v ?? "DELIVERY")}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        {fulfillmentType === "DELIVERY"
                          ? "Entrega"
                          : fulfillmentType === "PICKUP"
                            ? "Retirada"
                            : "Consumo local"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="DELIVERY">Entrega</SelectItem>
                      <SelectItem value="PICKUP">Retirada</SelectItem>
                      <SelectItem value="DINE_IN">Consumo local</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Pagamento</label>
                  <Select
                    value={paymentMethod}
                    onValueChange={(v) => setPaymentMethod(v ?? "PIX")}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue>{PAYMENT_METHOD_LABELS[paymentMethod]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                        <SelectItem key={k} value={k}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {fulfillmentType === "DELIVERY" && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input
                    value={deliveryStreet}
                    onChange={(e) => setDeliveryStreet(e.target.value)}
                    placeholder="Rua / Avenida"
                    className="sm:col-span-2"
                  />
                  <Input
                    value={deliveryNumber}
                    onChange={(e) => setDeliveryNumber(e.target.value)}
                    placeholder="Número"
                  />
                  <Input
                    value={deliveryNeighborhood}
                    onChange={(e) => setDeliveryNeighborhood(e.target.value)}
                    placeholder="Bairro"
                    className="sm:col-span-3"
                  />
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold">Itens do pedido</label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={products.length === 0}
                    onClick={() =>
                      setDraftItems((prev) => [
                        ...prev,
                        { productId: products[0].id, quantity: 1, observations: "" },
                      ])
                    }
                  >
                    <Plus className="mr-1 size-3" />
                    Adicionar item
                  </Button>
                </div>

                {draftItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="grid gap-2 rounded-[8px] border p-2.5 sm:grid-cols-[1fr_72px_auto]"
                  >
                    <Select
                      value={item.productId}
                      onValueChange={(v) =>
                        setDraftItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, productId: v ?? row.productId } : row
                          )
                        )
                      }
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue>
                          {products.find((p) => p.id === item.productId)?.name ||
                            "Selecione um produto"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {products.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name} — {formatBRL(p.effectivePriceCents)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      type="number"
                      min={1}
                      max={99}
                      value={item.quantity}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? { ...row, quantity: Math.max(1, Number(e.target.value)) }
                              : row
                          )
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 text-destructive"
                      onClick={() =>
                        setDraftItems((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                    <Input
                      value={item.observations}
                      onChange={(e) =>
                        setDraftItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, observations: e.target.value } : row
                          )
                        )
                      }
                      placeholder="Observação do item (ex.: sem cebola)"
                      className="sm:col-span-3"
                    />
                  </div>
                ))}
              </div>

              <div className="grid items-end gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium">Desconto (R$)</label>
                  <Input
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    placeholder="0,00"
                    inputMode="decimal"
                  />
                  {rawDiscountCents > draftSubtotal && draftSubtotal > 0 && (
                    <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                      Desconto limitado ao valor do subtotal ({formatBRL(draftSubtotal)}).
                    </p>
                  )}
                </div>
                <div className="flex flex-col justify-end rounded-[8px] border bg-muted/30 px-3 py-2 text-right">
                  {draftDiscountCents > 0 && (
                    <div className="mb-1 space-y-0.5 border-b pb-1 text-[11px]">
                      <div className="flex justify-between text-muted-foreground">
                        <span>Subtotal</span>
                        <span className="line-through">{formatBRL(draftSubtotal)}</span>
                      </div>
                      <div className="flex justify-between font-medium text-emerald-600 dark:text-emerald-400">
                        <span>Desconto</span>
                        <span>-{formatBRL(draftDiscountCents)}</span>
                      </div>
                    </div>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    {draftDiscountCents > 0 ? "Total com desconto" : "Total estimado"}
                  </p>
                  <p className="text-lg font-semibold leading-tight">
                    {formatBRL(draftTotal)}
                  </p>
                  {fulfillmentType === "DELIVERY" && (
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      + taxa de entrega da unidade
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Observações gerais</label>
                <Textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Instruções de entrega, troco, talheres..."
                />
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                  Criar pedido
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Order Detail Drawer */}
        <Sheet
          open={Boolean(selectedOrder)}
          onOpenChange={(open) => {
            if (!open) setSelectedOrder(null)
          }}
        >
          <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
            {selectedOrder && (
              <>
                <SheetHeader className="border-b pb-4">
                  <div className="flex items-center justify-between gap-2 pr-6">
                    <SheetTitle>Pedido {selectedOrder.code}</SheetTitle>
                    <ProfizaStatusBadge status={selectedOrder.status} />
                  </div>
                  <SheetDescription>
                    {formatDateTimeBR(selectedOrder.createdAt)} ·{" "}
                    {ORIGIN_LABELS[selectedOrder.origin] ?? selectedOrder.origin}
                  </SheetDescription>
                </SheetHeader>

                <div className="space-y-5 p-4 text-sm">
                  <div className="grid grid-cols-2 gap-3 rounded-[8px] border p-3 text-xs">
                    <div>
                      <p className="text-muted-foreground">Cliente</p>
                      <p className="mt-0.5 font-semibold">{selectedOrder.customerName}</p>
                      {selectedOrder.customerPhone && (
                        <p className="text-muted-foreground">
                          {selectedOrder.customerPhone}
                        </p>
                      )}
                    </div>
                    <div>
                      <p className="text-muted-foreground">Pagamento</p>
                      <p className="mt-0.5 font-semibold">
                        {PAYMENT_METHOD_LABELS[selectedOrder.paymentMethod] ??
                          selectedOrder.paymentMethod}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <ProfizaStatusBadge
                          status={selectedOrder.paymentStatus}
                          className="px-1.5 py-0 text-[10px]"
                        />
                        {selectedOrder.paymentStatus === "PENDING" &&
                          selectedOrder.status !== "CANCELLED" && (
                            <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                              (Devendo)
                            </span>
                          )}
                      </div>
                      {selectedOrder.payments?.[0] && (
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          Recibo {selectedOrder.payments[0].receiptCode}
                          {selectedOrder.payments[0].paidAt
                            ? ` · Pago em ${formatDateTimeBR(selectedOrder.payments[0].paidAt)}`
                            : ""}
                        </p>
                      )}
                    </div>
                  </div>

                  {selectedOrder.ingredientsDeductedAt && (
                    <div className="flex items-center gap-2 rounded-[8px] border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                      <ChefHat className="size-4 shrink-0" />
                      <span>
                        Insumos da cozinha baixados do estoque em{" "}
                        {formatDateTimeBR(selectedOrder.ingredientsDeductedAt)}
                      </span>
                    </div>
                  )}

                  {selectedOrder.paymentStatus !== "PAID" &&
                    selectedOrder.status !== "CANCELLED" &&
                    hasPermission("payments:confirm") && (
                      <form
                        onSubmit={handlePayOrder}
                        className="space-y-2.5 rounded-[8px] border border-amber-200 bg-amber-50/50 p-3 dark:border-amber-900/70 dark:bg-amber-950/30"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                            <CreditCard className="size-3.5" />
                            Registrar pagamento recebido
                          </p>
                          <span className="text-xs font-bold">
                            {formatBRL(selectedOrder.totalCents)}
                          </span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Select
                            value={payMethodChoice}
                            onValueChange={(v) => setPayMethodChoice(v ?? "PIX")}
                          >
                            <SelectTrigger className="h-8 bg-background text-xs">
                              <SelectValue>
                                {PAYMENT_METHOD_LABELS[payMethodChoice] ||
                                  payMethodChoice}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="PIX">Pix</SelectItem>
                              <SelectItem value="CREDIT_CARD">Cartão de crédito</SelectItem>
                              <SelectItem value="DEBIT_CARD">Cartão de débito</SelectItem>
                              <SelectItem value="CASH">Dinheiro</SelectItem>
                            </SelectContent>
                          </Select>
                          <Input
                            value={payNote}
                            onChange={(e) => setPayNote(e.target.value)}
                            placeholder="Obs. (ex.: Maquininha, Pix)"
                            className="h-8 bg-background text-xs"
                          />
                        </div>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={payingOrder}
                          className="h-8 w-full gap-1.5 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
                        >
                          {payingOrder ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="size-3.5" />
                          )}
                          Confirmar pagamento (Devendo → Pago)
                        </Button>
                      </form>
                    )}

                  {selectedOrder.deliveryAddress && (
                    <div className="rounded-[8px] border p-3 text-xs">
                      <p className="text-muted-foreground">Endereço de entrega</p>
                      <p className="mt-0.5 font-medium">
                        {selectedOrder.deliveryAddress.street || ""}
                        {selectedOrder.deliveryAddress.number
                          ? `, ${selectedOrder.deliveryAddress.number}`
                          : ""}
                        {selectedOrder.deliveryAddress.complement
                          ? ` (${selectedOrder.deliveryAddress.complement})`
                          : ""}
                        {selectedOrder.deliveryAddress.neighborhood
                          ? ` — ${selectedOrder.deliveryAddress.neighborhood}`
                          : ""}
                      </p>
                    </div>
                  )}

                  {selectedOrder.notes && (
                    <div className="rounded-[8px] border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                      <strong>Observação:</strong> {selectedOrder.notes}
                    </div>
                  )}

                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Itens ({selectedOrder.items.length})
                    </p>
                    <div className="divide-y rounded-[8px] border">
                      {selectedOrder.items.map((item) => (
                        <div key={item.id} className="p-3 text-xs">
                          <div className="flex justify-between gap-2 font-medium">
                            <span>
                              {item.quantity}x {item.productName}
                              {item.variantName ? ` (${item.variantName})` : ""}
                            </span>
                            <span>{formatBRL(item.totalCents)}</span>
                          </div>
                          {item.modifiers && item.modifiers.length > 0 && (
                            <p className="mt-1 text-muted-foreground">
                              +{" "}
                              {item.modifiers
                                .map((m) => `${m.name} (${formatBRL(m.priceCents)})`)
                                .join(", ")}
                            </p>
                          )}
                          {item.observations && (
                            <p className="mt-1 font-medium text-amber-700">
                              Obs.: {item.observations}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5 rounded-[8px] border p-3 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Subtotal</span>
                      <span>{formatBRL(selectedOrder.subtotalCents)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Taxa de entrega</span>
                      <span>{formatBRL(selectedOrder.deliveryFeeCents)}</span>
                    </div>
                    {selectedOrder.discountCents > 0 && (
                      <div className="flex justify-between text-emerald-600">
                        <span>Desconto</span>
                        <span>-{formatBRL(selectedOrder.discountCents)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t pt-2 text-sm font-semibold">
                      <span>Total</span>
                      <span>{formatBRL(selectedOrder.totalCents)}</span>
                    </div>
                  </div>

                  {/* Status transitions */}
                  {(hasPermission("orders:status") || hasPermission("orders:reopen")) && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Avançar fluxo
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {hasPermission("orders:status") &&
                          (NEXT_STATUS_ACTIONS[selectedOrder.status] ?? []).map((act) => (
                            <Button
                              key={act.to}
                              size="sm"
                              onClick={() =>
                                void handleStatusTransition(selectedOrder.id, act.to)
                              }
                            >
                              {act.label}
                            </Button>
                          ))}
                        {(selectedOrder.status === "CANCELLED" ||
                          selectedOrder.status === "COMPLETED") &&
                          hasPermission("orders:reopen") && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1.5"
                              onClick={() =>
                                void handleStatusTransition(
                                  selectedOrder.id,
                                  "CONFIRMED",
                                  { reopen: true, reason: "Reaberto pelo gestor" }
                                )
                              }
                            >
                              <RotateCcw className="size-3.5" />
                              Reabrir pedido
                            </Button>
                          )}
                      </div>
                    </div>
                  )}

                  {/* Timeline */}
                  {selectedOrder.statusHistory &&
                    selectedOrder.statusHistory.length > 0 && (
                      <div>
                        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          Timeline do pedido
                        </p>
                        <div className="space-y-2 border-l-2 border-border pl-3 text-xs">
                          {selectedOrder.statusHistory.map((h) => (
                            <div key={h.id}>
                              <p className="font-medium">
                                {STATUS_LABELS[h.toStatus] || h.toStatus}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {formatDateTimeBR(h.createdAt)}
                                {h.changedByName ? ` · ${h.changedByName}` : ""}
                                {h.reason ? ` · ${h.reason}` : ""}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* Print & Cancel/Delete Actions */}
                  <div className="flex flex-wrap gap-2 border-t pt-4">
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() =>
                        printOrderTicket(selectedOrder, "kitchen", user?.tenantName)
                      }
                    >
                      <Printer className="size-3.5" />
                      Comanda cozinha
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() =>
                        printOrderTicket(selectedOrder, "receipt", user?.tenantName)
                      }
                    >
                      <Printer className="size-3.5" />
                      Recibo cliente
                    </Button>

                    {selectedOrder.status !== "CANCELLED" &&
                      selectedOrder.status !== "COMPLETED" &&
                      hasPermission("orders:cancel") && (
                        <ProfizaConfirmationDialog
                          trigger={
                            <Button
                              variant="destructive"
                              size="sm"
                              className="gap-1.5"
                            >
                              <XCircle className="size-3.5" />
                              Cancelar pedido
                            </Button>
                          }
                          title={`Cancelar ${selectedOrder.code}?`}
                          description="O estoque dos itens será estornado automaticamente e o cancelamento ficará registrado no histórico."
                          confirmLabel="Cancelar pedido"
                          destructive
                          onConfirm={() =>
                            handleStatusTransition(selectedOrder.id, "CANCELLED", {
                              reason: "Cancelado no painel de pedidos",
                            })
                          }
                        />
                      )}

                    {(selectedOrder.status === "CANCELLED" ||
                      selectedOrder.status === "NEW") &&
                      hasPermission("orders:delete") && (
                        <ProfizaConfirmationDialog
                          trigger={
                            <Button variant="ghost" size="sm" className="text-destructive">
                              <Trash2 className="mr-1 size-3.5" />
                              Excluir
                            </Button>
                          }
                          title="Excluir pedido"
                          description="Deseja arquivar/excluir logicamente este pedido?"
                          confirmLabel="Excluir"
                          destructive
                          onConfirm={() => handleDeleteOrder(selectedOrder.id)}
                        />
                      )}
                  </div>
                </div>
              </>
            )}
          </SheetContent>
        </Sheet>
      </SidebarInset>
    </SidebarProvider>
  )
}
