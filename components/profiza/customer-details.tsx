"use client"

import * as React from "react"
import {
  Ban,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  ExternalLink,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  ShieldAlert,
  ShoppingBag,
} from "lucide-react"
import Link from "next/link"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ORIGIN_LABELS, PAYMENT_METHOD_LABELS } from "./order-card"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { ProfizaStatusBadge } from "./status-badge"
import { ProfizaConfirmationDialog } from "./confirmation-dialog"
import { formatBRL, formatDateTimeBR, getInitials } from "@/lib/utils/format"

export interface CustomerDetailData {
  id: string
  name: string
  phone: string
  phoneDisplay?: string
  whatsappDirectUrl?: string | null
  email: string | null
  maskedCpf: string | null
  notes: string | null
  tags: string[]
  segment: string
  isBlocked: boolean
  isRecurring: boolean
  anonymizedAt: string | null
  ordersCount: number
  unpaidOrdersCount?: number
  pendingBalanceCents?: number
  paidTotalCents?: number
  totalSpentCents: number
  avgTicketCents: number
  lastOrderAt: string | null
  addresses: Array<{
    id: string
    label: string
    street: string
    number: string
    complement: string | null
    neighborhood: string
    city: string
    state: string
    zipCode?: string | null
    isDefault: boolean
  }>
  orders: Array<{
    id: string
    code: string
    status: string
    origin: string
    fulfillmentType?: string
    paymentStatus: string
    paymentMethod?: string
    totalCents: number
    discountCents?: number
    notes?: string | null
    deliveryAddress?: Record<string, string> | null
    itemsCount: number
    items?: Array<{
      id: string
      productName: string
      variantName: string | null
      quantity: number
      totalCents: number
    }>
    latestPayment?: {
      receiptCode: string
      method: string
      status: string
      paidAt: string | null
    } | null
    createdAt: string
  }>
  conversations: Array<{
    id: string
    phone: string
    status: string
    unreadCount?: number
    lastMessagePreview: string | null
    lastMessageAt: string
    recentMessages?: Array<{
      id: string
      direction: string
      content: string
      createdAt: string
    }>
  }>
  createdAt: string
}

const SEGMENT_LABELS: Record<string, string> = {
  VIP: "VIP",
  RECURRING: "Recorrente",
  ACTIVE: "Ativo",
  NEW: "Novo",
  INACTIVE: "Inativo",
}

interface ProfizaCustomerDetailsProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  customer: CustomerDetailData | null
  onEdit?: (customer: CustomerDetailData) => void
  onAddAddress?: (
    customer: CustomerDetailData,
    address: {
      label: string
      street: string
      number: string
      complement?: string
      neighborhood: string
      city: string
      state: string
    }
  ) => Promise<void>
  onToggleBlock?: (customer: CustomerDetailData) => Promise<void>
  onPayOrder?: (orderId: string, method: string) => Promise<void>
  onExportLgpd?: (customer: CustomerDetailData) => Promise<void>
  onAnonymizeLgpd?: (customer: CustomerDetailData) => Promise<void>
}

export function ProfizaCustomerDetails({
  open,
  onOpenChange,
  customer,
  onEdit,
  onAddAddress,
  onToggleBlock,
  onPayOrder,
  onExportLgpd,
  onAnonymizeLgpd,
}: ProfizaCustomerDetailsProps) {
  const [payingOrderId, setPayingOrderId] = React.useState<string | null>(null)
  const [payMethod, setPayMethod] = React.useState("PIX")
  const [addingAddr, setAddingAddr] = React.useState(false)
  const [savingAddr, setSavingAddr] = React.useState(false)
  const [addrLabel, setAddrLabel] = React.useState("Principal")
  const [addrStreet, setAddrStreet] = React.useState("")
  const [addrNumber, setAddrNumber] = React.useState("")
  const [addrNeighborhood, setAddrNeighborhood] = React.useState("")
  const [addrCity, setAddrCity] = React.useState("São Paulo")
  const [addrState, setAddrState] = React.useState("SP")

  const handleSaveAddr = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!customer || !onAddAddress) return
    setSavingAddr(true)
    try {
      await onAddAddress(customer, {
        label: addrLabel.trim() || "Endereço",
        street: addrStreet.trim(),
        number: addrNumber.trim(),
        neighborhood: addrNeighborhood.trim(),
        city: addrCity.trim(),
        state: addrState.trim().toUpperCase(),
      })
      setAddingAddr(false)
      setAddrStreet("")
      setAddrNumber("")
      setAddrNeighborhood("")
    } finally {
      setSavingAddr(false)
    }
  }
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {customer && (
          <>
            <SheetHeader className="border-b pb-4">
              <div className="flex items-center gap-3">
                <Avatar className="size-12">
                  <AvatarFallback className="bg-primary text-sm font-semibold text-primary-foreground">
                    {getInitials(customer.name)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <SheetTitle className="truncate">{customer.name}</SheetTitle>
                  <SheetDescription className="truncate">
                    {customer.phoneDisplay || customer.phone}
                    {customer.email ? ` · ${customer.email}` : ""}
                    {customer.maskedCpf ? ` · CPF ${customer.maskedCpf}` : ""}
                  </SheetDescription>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Calendar className="size-3" />
                    Cliente desde {formatDateTimeBR(customer.createdAt).split(" ")[0]}
                    {customer.lastOrderAt
                      ? ` · Último pedido ${formatDateTimeBR(customer.lastOrderAt)}`
                      : ""}
                  </p>
                </div>
                {onEdit && !customer.anonymizedAt && (
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-8 shrink-0"
                    aria-label="Editar cliente"
                    onClick={() => onEdit(customer)}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge variant="secondary">
                  {SEGMENT_LABELS[customer.segment] || customer.segment}
                </Badge>
                {customer.isRecurring && (
                  <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
                    Cliente recorrente
                  </Badge>
                )}
                {customer.isBlocked && (
                  <Badge variant="destructive">Bloqueado</Badge>
                )}
                {(customer.pendingBalanceCents ?? 0) > 0 && (
                  <Badge
                    variant="outline"
                    className="border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300"
                  >
                    Devendo {formatBRL(customer.pendingBalanceCents ?? 0)}
                  </Badge>
                )}
                {customer.tags.map((t) => (
                  <Badge key={t} variant="outline">
                    {t}
                  </Badge>
                ))}
              </div>
            </SheetHeader>

            <div className="space-y-5 p-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-[8px] border p-2.5">
                  <p className="text-[11px] text-muted-foreground">Pedidos</p>
                  <p className="mt-1 text-base font-semibold">{customer.ordersCount}</p>
                </div>
                <div className="rounded-[8px] border p-2.5">
                  <p className="text-[11px] text-muted-foreground">Total gasto</p>
                  <p className="mt-1 text-sm font-semibold">
                    {formatBRL(customer.totalSpentCents)}
                  </p>
                </div>
                <div className="rounded-[8px] border p-2.5">
                  <p className="text-[11px] text-muted-foreground">Ticket médio</p>
                  <p className="mt-1 text-sm font-semibold">
                    {formatBRL(customer.avgTicketCents)}
                  </p>
                </div>
                <div
                  className={`rounded-[8px] border p-2.5 ${
                    (customer.pendingBalanceCents ?? 0) > 0
                      ? "border-amber-200 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/40"
                      : "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30"
                  }`}
                >
                  <p className="text-[11px] text-muted-foreground">
                    {(customer.pendingBalanceCents ?? 0) > 0 ? "Em aberto" : "Financeiro"}
                  </p>
                  <p
                    className={`mt-1 text-sm font-semibold ${
                      (customer.pendingBalanceCents ?? 0) > 0
                        ? "text-amber-800 dark:text-amber-300"
                        : "text-emerald-700 dark:text-emerald-300"
                    }`}
                  >
                    {(customer.pendingBalanceCents ?? 0) > 0
                      ? formatBRL(customer.pendingBalanceCents ?? 0)
                      : "Em dia"}
                  </p>
                </div>
              </div>

              {customer.notes && (
                <div className="rounded-[8px] border bg-muted/40 p-3 text-xs">
                  <p className="font-semibold text-foreground">Observações internas</p>
                  <p className="mt-1 text-muted-foreground">{customer.notes}</p>
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="flex items-center gap-1.5 text-xs font-semibold">
                    <MapPin className="size-3.5 text-primary" />
                    Endereços ({customer.addresses.length})
                  </p>
                  {onAddAddress && !customer.anonymizedAt && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 gap-1 px-2 text-xs"
                      onClick={() => setAddingAddr((v) => !v)}
                    >
                      <Plus className="size-3" />
                      {addingAddr ? "Cancelar" : "Adicionar"}
                    </Button>
                  )}
                </div>
                {addingAddr && onAddAddress && (
                  <form
                    onSubmit={handleSaveAddr}
                    className="mb-3 space-y-2 rounded-[8px] border bg-muted/30 p-2.5"
                  >
                    <div className="grid grid-cols-3 gap-2">
                      <Input
                        value={addrLabel}
                        onChange={(e) => setAddrLabel(e.target.value)}
                        placeholder="Rótulo (Casa, Trabalho)"
                        className="col-span-3 h-8 text-xs"
                      />
                      <Input
                        required
                        value={addrStreet}
                        onChange={(e) => setAddrStreet(e.target.value)}
                        placeholder="Rua *"
                        className="col-span-2 h-8 text-xs"
                      />
                      <Input
                        required
                        value={addrNumber}
                        onChange={(e) => setAddrNumber(e.target.value)}
                        placeholder="Nº *"
                        className="h-8 text-xs"
                      />
                      <Input
                        required
                        value={addrNeighborhood}
                        onChange={(e) => setAddrNeighborhood(e.target.value)}
                        placeholder="Bairro *"
                        className="h-8 text-xs"
                      />
                      <Input
                        required
                        value={addrCity}
                        onChange={(e) => setAddrCity(e.target.value)}
                        placeholder="Cidade *"
                        className="h-8 text-xs"
                      />
                      <Input
                        required
                        maxLength={2}
                        value={addrState}
                        onChange={(e) => setAddrState(e.target.value)}
                        placeholder="UF *"
                        className="h-8 text-xs"
                      />
                    </div>
                    <Button type="submit" size="sm" className="h-7 text-xs" disabled={savingAddr}>
                      {savingAddr ? "Salvando..." : "Salvar endereço"}
                    </Button>
                  </form>
                )}
                {customer.addresses.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Nenhum endereço cadastrado.</p>
                ) : (
                  <div className="space-y-2">
                    {customer.addresses.map((addr) => {
                      const locParts = [
                        addr.neighborhood,
                        addr.city && addr.state
                          ? `${addr.city}/${addr.state}`
                          : addr.city || addr.state,
                        addr.zipCode,
                      ].filter(Boolean)
                      return (
                        <div key={addr.id} className="rounded-[8px] border p-2.5 text-xs">
                          <p className="font-medium">
                            {addr.label} {addr.isDefault ? "(Padrão)" : ""}
                          </p>
                          <p className="text-muted-foreground">
                            {addr.street}, {addr.number}
                            {addr.complement ? ` - ${addr.complement}` : ""}
                            {locParts.length > 0 ? ` · ${locParts.join(" · ")}` : ""}
                          </p>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* WhatsApp & Conversas */}
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-semibold">
                    <MessageCircle className="size-3.5 text-emerald-600" />
                    WhatsApp & Conversas ({customer.conversations.length})
                  </p>
                  <div className="flex items-center gap-1">
                    {customer.whatsappDirectUrl && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 gap-1 px-2 text-[11px] text-emerald-700 hover:text-emerald-800 dark:text-emerald-400"
                        render={
                          <a
                            href={customer.whatsappDirectUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          />
                        }
                      >
                        <ExternalLink className="size-3" />
                        wa.me
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 gap-1 px-2 text-[11px]"
                      render={
                        <Link
                          href={`/whatsapp?phone=${encodeURIComponent(customer.phone)}`}
                        />
                      }
                    >
                      Abrir Inbox
                    </Button>
                  </div>
                </div>
                <div className="rounded-[8px] border bg-muted/20 p-2.5 text-xs">
                  <p className="flex items-center gap-1.5 font-medium">
                    <Phone className="size-3 text-muted-foreground" />
                    {customer.phoneDisplay || customer.phone}
                  </p>
                  {customer.conversations.length === 0 ? (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Nenhuma conversa registrada no Inbox ainda. Clique em &ldquo;Abrir Inbox&rdquo; ou &ldquo;wa.me&rdquo; para iniciar atendimento.
                    </p>
                  ) : (
                    <div className="mt-2 space-y-2 border-t pt-2">
                      {customer.conversations.slice(0, 3).map((cv) => (
                        <Link
                          key={cv.id}
                          href={`/whatsapp?phone=${encodeURIComponent(cv.phone)}`}
                          className="block rounded border bg-background p-2 transition-colors hover:border-primary/40"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">
                              {cv.status === "ARCHIVED"
                                ? "Conversa arquivada"
                                : "Conversa ativa"}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {(cv.unreadCount ?? 0) > 0 && (
                                <Badge className="h-4 px-1 text-[9px]">
                                  {cv.unreadCount} novas
                                </Badge>
                              )}
                              <span className="text-[10px] text-muted-foreground">
                                {formatDateTimeBR(cv.lastMessageAt)}
                              </span>
                            </div>
                          </div>
                          {cv.lastMessagePreview && (
                            <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                              {cv.lastMessagePreview}
                            </p>
                          )}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
                  <ShoppingBag className="size-3.5 text-primary" />
                  Histórico de pedidos ({customer.orders.length})
                </p>
                {customer.orders.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Nenhum pedido realizado ainda.</p>
                ) : (
                  <div className="space-y-2">
                    {customer.orders.slice(0, 10).map((o) => {
                      const isUnpaid =
                        o.status !== "CANCELLED" &&
                        o.paymentStatus !== "PAID" &&
                        o.paymentStatus !== "REFUNDED"
                      return (
                        <div
                          key={o.id}
                          className="space-y-2 rounded-[8px] border p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <p className="font-semibold">
                                {o.code}{" "}
                                <span className="font-normal text-muted-foreground">
                                  · {ORIGIN_LABELS[o.origin] || o.origin}
                                  {o.fulfillmentType === "PICKUP"
                                    ? " · Retirada"
                                    : " · Entrega"}
                                </span>
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {formatDateTimeBR(o.createdAt)} · {o.itemsCount}{" "}
                                {o.itemsCount === 1 ? "item" : "itens"}
                                {o.paymentMethod
                                  ? ` · ${PAYMENT_METHOD_LABELS[o.paymentMethod] || o.paymentMethod}`
                                  : ""}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="font-semibold">{formatBRL(o.totalCents)}</p>
                              <div className="mt-1 flex flex-wrap justify-end gap-1">
                                <ProfizaStatusBadge
                                  status={o.status}
                                  className="px-1.5 py-0 text-[10px]"
                                />
                                <ProfizaStatusBadge
                                  status={o.paymentStatus}
                                  className="px-1.5 py-0 text-[10px]"
                                />
                              </div>
                            </div>
                          </div>
                          {o.items && o.items.length > 0 && (
                            <div className="rounded bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground">
                              {o.items
                                .map(
                                  (it) =>
                                    `${it.quantity}x ${it.productName}${
                                      it.variantName ? ` (${it.variantName})` : ""
                                    }`
                                )
                                .join(" · ")}
                            </div>
                          )}
                          {o.deliveryAddress?.street && (
                            <p className="text-[11px] text-muted-foreground">
                              <span className="font-medium text-foreground">Entrega:</span>{" "}
                              {o.deliveryAddress.street}
                              {o.deliveryAddress.number ? `, ${o.deliveryAddress.number}` : ""}
                              {o.deliveryAddress.neighborhood
                                ? ` — ${o.deliveryAddress.neighborhood}`
                                : ""}
                            </p>
                          )}
                          {o.latestPayment && (
                            <p className="text-[10px] text-muted-foreground">
                              Recibo {o.latestPayment.receiptCode}
                              {o.latestPayment.paidAt
                                ? ` · Pago em ${formatDateTimeBR(o.latestPayment.paidAt)}`
                                : " · Aguardando pagamento"}
                            </p>
                          )}
                          {isUnpaid && onPayOrder && (
                            <div className="flex flex-wrap items-center justify-between gap-1.5 border-t pt-2">
                              <div className="flex items-center gap-1">
                                {(["PIX", "CREDIT_CARD", "DEBIT_CARD", "CASH"] as const).map(
                                  (m) => (
                                    <button
                                      key={m}
                                      type="button"
                                      onClick={() => setPayMethod(m)}
                                      className={`rounded border px-1.5 py-0.5 text-[10px] ${
                                        payMethod === m
                                          ? "border-primary bg-primary/10 font-semibold text-primary"
                                          : "text-muted-foreground hover:bg-muted"
                                      }`}
                                    >
                                      {m === "PIX"
                                        ? "Pix"
                                        : m === "CREDIT_CARD"
                                          ? "Crédito"
                                          : m === "DEBIT_CARD"
                                            ? "Débito"
                                            : "Dinheiro"}
                                    </button>
                                  )
                                )}
                              </div>
                              <Button
                                size="sm"
                                className="h-6 gap-1 bg-emerald-600 px-2 text-[10px] text-white hover:bg-emerald-700"
                                disabled={payingOrderId === o.id}
                                onClick={async () => {
                                  setPayingOrderId(o.id)
                                  try {
                                    await onPayOrder(o.id, payMethod)
                                  } finally {
                                    setPayingOrderId(null)
                                  }
                                }}
                              >
                                <CreditCard className="size-3" />
                                {payingOrderId === o.id ? "Salvando..." : "Receber"}
                              </Button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 border-t pt-4">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-xs"
                  render={
                    <Link
                      href={`/whatsapp?phone=${encodeURIComponent(customer.phone)}`}
                    />
                  }
                >
                  <MessageCircle className="size-3.5" />
                  Abrir WhatsApp
                </Button>

                {onToggleBlock && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5 text-xs"
                    onClick={() => onToggleBlock(customer)}
                  >
                    {customer.isBlocked ? (
                      <>
                        <CheckCircle2 className="size-3.5 text-emerald-600" />
                        Desbloquear
                      </>
                    ) : (
                      <>
                        <Ban className="size-3.5 text-amber-600" />
                        Bloquear
                      </>
                    )}
                  </Button>
                )}

                {onExportLgpd && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5 text-xs"
                    onClick={() => onExportLgpd(customer)}
                  >
                    <Download className="size-3.5" />
                    Exportar LGPD
                  </Button>
                )}

                {onAnonymizeLgpd && !customer.anonymizedAt && (
                  <ProfizaConfirmationDialog
                    trigger={
                      <Button
                        variant="destructive"
                        size="sm"
                        className="gap-1.5 text-xs"
                      >
                        <ShieldAlert className="size-3.5" />
                        Anonimizar (LGPD)
                      </Button>
                    }
                    title="Anonimizar titular (LGPD)"
                    description="Esta ação removerá permanentemente nome, telefone, e-mail, CPF e endereços do cliente, preservando apenas os registros fiscais anônimos. Deseja continuar?"
                    confirmLabel="Anonimizar dados"
                    destructive
                    onConfirm={() => onAnonymizeLgpd(customer)}
                  />
                )}
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
