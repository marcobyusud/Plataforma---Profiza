"use client"

import * as React from "react"
import Link from "next/link"
import {
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCcw,
  Search,
  Settings2,
} from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { ProfizaMetricCard } from "@/components/profiza/metric-card"
import { ProfizaStatusBadge } from "@/components/profiza/status-badge"
import { ProfizaEmptyState } from "@/components/profiza/empty-state"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { ProfizaPagination } from "@/components/profiza/pagination"
import { RequirePermission } from "@/components/profiza/require-permission"
import {
  PAYMENT_METHOD_LABELS,
  type ProfizaOrderSummary,
} from "@/components/profiza/order-card"
import { Badge } from "@/components/ui/badge"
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
import { useDebounce } from "@/hooks/use-debounce"
import { useRealtimeEvents } from "@/hooks/use-realtime"
import { apiFetch } from "@/lib/api-client"
import { copyToClipboardSafe, downloadAuthenticatedCsv } from "@/lib/utils/download"
import { formatBRL, formatDateTimeBR, parseBRLStrict } from "@/lib/utils/format"

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  ALL: "Todos status",
  PENDING: "Pendente",
  APPROVED: "Aprovado",
  REFUNDED: "Estornado",
  PARTIALLY_REFUNDED: "Estorno parcial",
  REJECTED: "Recusado",
}

const PROVIDER_LABELS: Record<string, string> = {
  MANUAL: "Manual / Presencial",
  MERCADO_PAGO: "Mercado Pago",
  PAGARME: "Pagar.me",
}

interface PaymentRow {
  id: string
  receiptCode: string
  orderId: string
  orderCode: string
  customerName: string
  provider: string
  method: string
  status: string
  amountCents: number
  feeCents: number
  netAmountCents: number
  refundedCents: number
  pixCopyPaste: string | null
  checkoutUrl: string | null
  confirmedVia: string | null
  paidAt: string | null
  createdAt: string
}

export default function PaymentsPage() {
  const { hasPermission } = useAuth()
  const [payments, setPayments] = React.useState<PaymentRow[]>([])
  const [summary, setSummary] = React.useState({
    grossCents: 0,
    pendingCents: 0,
    refundedCents: 0,
    feesCents: 0,
    netCents: 0,
  })
  const [pagination, setPagination] = React.useState({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 1,
  })
  const [search, setSearch] = React.useState("")
  const debouncedSearch = useDebounce(search, 300)
  const [statusFilter, setStatusFilter] = React.useState("ALL")
  const [methodFilter, setMethodFilter] = React.useState("ALL")
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  // New charge modal
  const [chargeOpen, setChargeOpen] = React.useState(false)
  const [orders, setOrders] = React.useState<ProfizaOrderSummary[]>([])
  const [selectedOrderId, setSelectedOrderId] = React.useState("")
  const [chargeMethod, setChargeMethod] = React.useState("PIX")
  const [chargeProvider, setChargeProvider] = React.useState("MANUAL")
  const [payerEmail, setPayerEmail] = React.useState("")
  const [saving, setSaving] = React.useState(false)

  // Refund modal
  const [refundTarget, setRefundTarget] = React.useState<PaymentRow | null>(null)
  const [refundAmount, setRefundAmount] = React.useState("")
  const [refundReason, setRefundReason] = React.useState("")

  // Confirm manual payment modal (lets operator confirm exact Pix/Card/Cash method)
  const [confirmTarget, setConfirmTarget] = React.useState<PaymentRow | null>(null)
  const [confirmMethod, setConfirmMethod] = React.useState("PIX")
  const [confirmNote, setConfirmNote] = React.useState("")

  const loadPayments = React.useCallback(
    async (page = 1) => {
      try {
        const sp = new URLSearchParams({
          page: String(page),
          pageSize: "25",
          status: statusFilter,
          method: methodFilter,
        })
        if (debouncedSearch.trim()) sp.set("search", debouncedSearch.trim())
        const res = await apiFetch<{
          summary: typeof summary
          items: PaymentRow[]
          pagination: typeof pagination
        }>(`/api/payments?${sp.toString()}`)
        setError(null)
        setSummary(res.summary)
        setPayments(res.items)
        setPagination(res.pagination)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Erro ao carregar pagamentos.")
      } finally {
        setLoading(false)
      }
    },
    [debouncedSearch, statusFilter, methodFilter]
  )

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadPayments(1)
    })
    return () => {
      cancelled = true
    }
  }, [loadPayments])

  useRealtimeEvents((ev) => {
    if (
      ev.type === "payment.updated" ||
      ev.type === "order.created" ||
      ev.type === "order.updated" ||
      ev.type === "order.status_changed"
    ) {
      void loadPayments(pagination.page)
    }
  })

  const openChargeDialog = async () => {
    setChargeOpen(true)
    setPayerEmail("")
    try {
      const res = await apiFetch<{ items: ProfizaOrderSummary[] }>(
        "/api/orders?pageSize=50"
      )
      const eligible = res.items.filter(
        (o) => o.status !== "CANCELLED" && o.paymentStatus !== "PAID"
      )
      setOrders(eligible)
      setSelectedOrderId(eligible[0]?.id ?? "")
    } catch {
      toast.error("Não foi possível carregar os pedidos.")
    }
  }

  const handleCreateCharge = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedOrderId) {
      toast.error("Selecione um pedido pendente de pagamento.")
      return
    }
    setSaving(true)
    try {
      await apiFetch("/api/payments", {
        method: "POST",
        body: JSON.stringify({
          orderId: selectedOrderId,
          method: chargeMethod,
          provider: chargeProvider,
          ...(payerEmail.trim() ? { payerEmail: payerEmail.trim() } : {}),
        }),
      })
      toast.success("Cobrança registrada!")
      setChargeOpen(false)
      await loadPayments(1)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao criar cobrança.")
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmManual = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!confirmTarget) return
    setSaving(true)
    try {
      await apiFetch(`/api/payments/${confirmTarget.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({
          method: confirmMethod,
          note: confirmNote.trim() || null,
        }),
      })
      toast.success(
        `Pagamento de ${confirmTarget.orderCode} confirmado (${PAYMENT_METHOD_LABELS[confirmMethod] || confirmMethod}) — pedido atualizado para Pago!`
      )
      setConfirmTarget(null)
      setConfirmNote("")
      await loadPayments(pagination.page)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao confirmar pagamento.")
    } finally {
      setSaving(false)
    }
  }

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!refundTarget) return

    let amountCents: number | undefined = undefined
    if (refundAmount.trim() !== "") {
      const parsed = parseBRLStrict(refundAmount)
      if (parsed === null || parsed <= 0) {
        toast.error("Informe um valor numérico válido maior que zero para o estorno.")
        return
      }
      const maxRemaining = refundTarget.amountCents - refundTarget.refundedCents
      if (parsed > maxRemaining) {
        toast.error(`O valor máximo disponível para estorno é ${formatBRL(maxRemaining)}.`)
        return
      }
      amountCents = parsed
    }

    setSaving(true)
    try {
      await apiFetch(`/api/payments/${refundTarget.id}/refund`, {
        method: "POST",
        body: JSON.stringify({
          ...(amountCents !== undefined ? { amountCents } : {}),
          reason: refundReason,
        }),
      })
      toast.success("Estorno processado e registrado!")
      setRefundTarget(null)
      setRefundAmount("")
      setRefundReason("")
      await loadPayments(pagination.page)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao estornar pagamento.")
    } finally {
      setSaving(false)
    }
  }

  const handleExportPayments = () => {
    const sp = new URLSearchParams({
      format: "csv",
      status: statusFilter,
      method: methodFilter,
    })
    if (debouncedSearch.trim()) sp.set("search", debouncedSearch.trim())
    void downloadAuthenticatedCsv(
      `/api/payments?${sp.toString()}`,
      "profiza-pagamentos.csv"
    )
  }

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <header className="flex h-16 items-center justify-between border-b px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="md:hidden" />
            <div>
              <p className="text-sm font-semibold">Pagamentos & Financeiro</p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Cobranças, webhooks assinados, taxas, conciliação e estornos
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            {hasPermission("admin:integrations") && (
              <Button
                variant="outline"
                size="sm"
                render={<Link href="/admin" />}
              >
                <Settings2 className="size-4" />
                <span className="hidden sm:inline">Gateways</span>
              </Button>
            )}
            {hasPermission("reports:export") && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportPayments}
              >
                <Download className="size-4" />
                <span className="hidden sm:inline">Exportar</span>
              </Button>
            )}
            {hasPermission("payments:create") && (
              <Button size="sm" onClick={() => void openChargeDialog()}>
                <Plus className="size-4" />
                <span className="hidden sm:inline">Nova cobrança</span>
              </Button>
            )}
          </div>
        </header>

        <RequirePermission permission="payments:read">
        <main className="mx-auto w-full max-w-[1440px] space-y-4 p-4 sm:p-6">
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <ProfizaMetricCard
              label="Volume aprovado"
              value={formatBRL(summary.grossCents)}
              change={`Taxas: ${formatBRL(summary.feesCents)}`}
              comparisonLabel="no período"
              icon={CircleDollarSign}
              loading={loading}
            />
            <ProfizaMetricCard
              label="Receita líquida"
              value={formatBRL(summary.netCents)}
              icon={CreditCard}
              loading={loading}
            />
            <ProfizaMetricCard
              label="Pendente"
              value={formatBRL(summary.pendingCents)}
              icon={Clock3}
              loading={loading}
            />
            <ProfizaMetricCard
              label="Estornado"
              value={formatBRL(summary.refundedCents)}
              trend="down"
              icon={RefreshCcw}
              loading={loading}
            />
          </section>

          {error ? (
            <ProfizaErrorState
              description={error}
              onRetry={() => void loadPayments(pagination.page)}
            />
          ) : (
            <Card className="overflow-hidden rounded-[8px]">
              <CardHeader className="flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <CardTitle>Transações</CardTitle>
                <div className="flex flex-wrap gap-2">
                  <div className="relative w-52">
                    <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      className="h-8 pl-8"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Buscar comprovante ou pedido"
                    />
                  </div>
                  <Select
                    value={statusFilter}
                    onValueChange={(v) => setStatusFilter(v ?? "ALL")}
                  >
                    <SelectTrigger className="h-8 w-40">
                      <SelectValue>
                        {PAYMENT_STATUS_LABELS[statusFilter] || statusFilter}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos status</SelectItem>
                      <SelectItem value="PENDING">Pendente</SelectItem>
                      <SelectItem value="APPROVED">Aprovado</SelectItem>
                      <SelectItem value="REFUNDED">Estornado</SelectItem>
                      <SelectItem value="PARTIALLY_REFUNDED">Estorno parcial</SelectItem>
                      <SelectItem value="REJECTED">Recusado</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={methodFilter}
                    onValueChange={(v) => setMethodFilter(v ?? "ALL")}
                  >
                    <SelectTrigger className="h-8 w-40">
                      <SelectValue>
                        {methodFilter === "ALL"
                          ? "Todos métodos"
                          : PAYMENT_METHOD_LABELS[methodFilter] || methodFilter}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Todos métodos</SelectItem>
                      <SelectItem value="PIX">Pix</SelectItem>
                      <SelectItem value="CREDIT_CARD">Cartão de crédito</SelectItem>
                      <SelectItem value="DEBIT_CARD">Cartão de débito</SelectItem>
                      <SelectItem value="CASH">Dinheiro</SelectItem>
                      <SelectItem value="ON_DELIVERY">Na entrega</SelectItem>
                      <SelectItem value="ON_PICKUP">Na retirada</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>
              <CardContent className="px-0 pb-0">
                {loading ? (
                  <div className="p-4">
                    <ProfizaLoadingState rows={5} />
                  </div>
                ) : payments.length === 0 ? (
                  <div className="p-4">
                    <ProfizaEmptyState
                      icon={CreditCard}
                      title="Nenhuma transação encontrada"
                      description="Gere cobranças para pedidos ou ajuste os filtros."
                    />
                  </div>
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-6">Comprovante</TableHead>
                          <TableHead>Pedido</TableHead>
                          <TableHead className="hidden md:table-cell">Cliente</TableHead>
                          <TableHead>Método</TableHead>
                          <TableHead className="hidden lg:table-cell">Data</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Valor</TableHead>
                          <TableHead className="pr-4 text-right">Ações</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {payments.map((p) => (
                          <TableRow key={p.id}>
                            <TableCell className="pl-6">
                              <div className="font-medium">{p.receiptCode}</div>
                              <Badge variant="secondary" className="mt-0.5 text-[10px]">
                                {p.provider}
                              </Badge>
                            </TableCell>
                            <TableCell className="font-medium">{p.orderCode}</TableCell>
                            <TableCell className="hidden md:table-cell">
                              {p.customerName}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {PAYMENT_METHOD_LABELS[p.method] || p.method}
                            </TableCell>
                            <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                              {formatDateTimeBR(p.createdAt)}
                            </TableCell>
                            <TableCell>
                              <ProfizaStatusBadge status={p.status} />
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="font-semibold">
                                {formatBRL(p.amountCents)}
                              </div>
                              {p.feeCents > 0 && (
                                <div className="text-[10px] text-muted-foreground">
                                  Taxa {formatBRL(p.feeCents)}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="pr-4 text-right">
                              <div className="inline-flex items-center gap-1">
                                {p.pixCopyPaste && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-8"
                                    title="Copiar Pix"
                                    onClick={() =>
                                      void copyToClipboardSafe(
                                        p.pixCopyPaste || "",
                                        "Código Pix copiado!"
                                      )
                                    }
                                  >
                                    <Copy className="size-3.5" />
                                  </Button>
                                )}
                                {p.checkoutUrl && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-8"
                                    title="Abrir link de pagamento"
                                    render={
                                      <a
                                        href={p.checkoutUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                      />
                                    }
                                  >
                                    <ExternalLink className="size-3.5" />
                                  </Button>
                                )}
                                {p.status === "PENDING" &&
                                  p.provider === "MANUAL" &&
                                  hasPermission("payments:confirm") && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-7 gap-1 text-xs"
                                      onClick={() => {
                                        setConfirmTarget(p)
                                        setConfirmMethod(
                                          p.method === "ON_DELIVERY" ||
                                            p.method === "ON_PICKUP"
                                            ? "PIX"
                                            : p.method
                                        )
                                        setConfirmNote("")
                                      }}
                                    >
                                      <CheckCircle2 className="size-3.5 text-emerald-600" />
                                      Confirmar
                                    </Button>
                                  )}
                                {(p.status === "APPROVED" ||
                                  p.status === "PARTIALLY_REFUNDED") &&
                                  hasPermission("payments:refund") && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 text-xs text-destructive"
                                      onClick={() => {
                                        setRefundTarget(p)
                                        setRefundAmount(
                                          ((p.amountCents - p.refundedCents) / 100)
                                            .toFixed(2)
                                            .replace(".", ",")
                                        )
                                      }}
                                    >
                                      Estornar
                                    </Button>
                                  )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <ProfizaPagination
                      page={pagination.page}
                      totalPages={pagination.totalPages}
                      total={pagination.total}
                      onPageChange={(p) => void loadPayments(p)}
                    />
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </main>
        </RequirePermission>

        {/* New Charge Dialog */}
        <Dialog open={chargeOpen} onOpenChange={setChargeOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Criar cobrança</DialogTitle>
              <DialogDescription>
                Gateways online (Mercado Pago / Pagar.me) exigem credenciais válidas e confirmação via webhook assinado.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleCreateCharge}>
              <div>
                <label className="mb-1 block text-xs font-medium">Pedido</label>
                <Select
                  value={selectedOrderId}
                  onValueChange={(v) => setSelectedOrderId(v ?? "")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {orders.find((o) => o.id === selectedOrderId)?.code ||
                        "Selecione o pedido"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {orders.map((o) => (
                      <SelectItem key={o.id} value={o.id}>
                        {o.code} · {o.customerName} ({formatBRL(o.totalCents)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">Método</label>
                  <Select
                    value={chargeMethod}
                    onValueChange={(v) => setChargeMethod(v ?? "PIX")}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue>{PAYMENT_METHOD_LABELS[chargeMethod]}</SelectValue>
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
                <div>
                  <label className="mb-1 block text-xs font-medium">Provedor</label>
                  <Select
                    value={chargeProvider}
                    onValueChange={(v) => setChargeProvider(v ?? "MANUAL")}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        {PROVIDER_LABELS[chargeProvider] || chargeProvider}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="MANUAL">Manual / Presencial</SelectItem>
                      <SelectItem value="MERCADO_PAGO">Mercado Pago</SelectItem>
                      <SelectItem value="PAGARME">Pagar.me</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {chargeProvider !== "MANUAL" && (
                <div>
                  <label htmlFor="payer-email" className="mb-1 block text-xs font-medium">
                    E-mail do pagador (opcional)
                  </label>
                  <Input
                    id="payer-email"
                    type="email"
                    value={payerEmail}
                    onChange={(e) => setPayerEmail(e.target.value)}
                    placeholder="cliente@email.com"
                  />
                </div>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setChargeOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving || !selectedOrderId}>
                  {saving && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                  Gerar cobrança
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Confirm Payment Dialog */}
        <Dialog
          open={Boolean(confirmTarget)}
          onOpenChange={(o) => !o && setConfirmTarget(null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Confirmar recebimento</DialogTitle>
              <DialogDescription>
                Pedido {confirmTarget?.orderCode} ({confirmTarget?.customerName}) ·{" "}
                {confirmTarget ? formatBRL(confirmTarget.amountCents) : ""}
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleConfirmManual}>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  Forma de pagamento efetiva *
                </label>
                <Select
                  value={confirmMethod}
                  onValueChange={(v) => setConfirmMethod(v ?? "PIX")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {PAYMENT_METHOD_LABELS[confirmMethod] || confirmMethod}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PIX">Pix</SelectItem>
                    <SelectItem value="CREDIT_CARD">Cartão de crédito</SelectItem>
                    <SelectItem value="DEBIT_CARD">Cartão de débito</SelectItem>
                    <SelectItem value="CASH">Dinheiro</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  Observação / comprovante (opcional)
                </label>
                <Input
                  value={confirmNote}
                  onChange={(e) => setConfirmNote(e.target.value)}
                  placeholder="Ex.: Pix confirmado no extrato, Maquininha débito..."
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConfirmTarget(null)}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={saving}
                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  {saving && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                  Confirmar e marcar como Pago
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Refund Dialog */}
        <Dialog
          open={Boolean(refundTarget)}
          onOpenChange={(o) => !o && setRefundTarget(null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Estornar pagamento {refundTarget?.receiptCode}</DialogTitle>
              <DialogDescription>
                Valor disponível para estorno:{" "}
                {formatBRL(
                  (refundTarget?.amountCents ?? 0) - (refundTarget?.refundedCents ?? 0)
                )}
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleRefund}>
              <Input
                required
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                placeholder="Valor do estorno (R$)"
              />
              <Input
                required
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Motivo do estorno *"
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRefundTarget(null)}
                >
                  Cancelar
                </Button>
                <Button type="submit" variant="destructive" disabled={saving}>
                  Confirmar estorno
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </SidebarInset>
    </SidebarProvider>
  )
}
