"use client"

import * as React from "react"
import {
  Ban,
  CheckCircle2,
  Download,
  MapPin,
  MessageCircle,
  ShieldAlert,
  ShoppingBag,
} from "lucide-react"
import Link from "next/link"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
  email: string | null
  maskedCpf: string | null
  notes: string | null
  tags: string[]
  segment: string
  isBlocked: boolean
  isRecurring: boolean
  anonymizedAt: string | null
  ordersCount: number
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
    isDefault: boolean
  }>
  orders: Array<{
    id: string
    code: string
    status: string
    origin: string
    paymentStatus: string
    totalCents: number
    itemsCount: number
    createdAt: string
  }>
  conversations: Array<{
    id: string
    phone: string
    status: string
    lastMessagePreview: string | null
    lastMessageAt: string
  }>
  createdAt: string
}

interface ProfizaCustomerDetailsProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  customer: CustomerDetailData | null
  onToggleBlock?: (customer: CustomerDetailData) => Promise<void>
  onExportLgpd?: (customer: CustomerDetailData) => Promise<void>
  onAnonymizeLgpd?: (customer: CustomerDetailData) => Promise<void>
}

export function ProfizaCustomerDetails({
  open,
  onOpenChange,
  customer,
  onToggleBlock,
  onExportLgpd,
  onAnonymizeLgpd,
}: ProfizaCustomerDetailsProps) {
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
                    {customer.phone}
                    {customer.email ? ` · ${customer.email}` : ""}
                  </SheetDescription>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge variant="secondary">{customer.segment}</Badge>
                {customer.isRecurring && (
                  <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
                    Cliente recorrente
                  </Badge>
                )}
                {customer.isBlocked && (
                  <Badge variant="destructive">Bloqueado</Badge>
                )}
                {customer.tags.map((t) => (
                  <Badge key={t} variant="outline">
                    {t}
                  </Badge>
                ))}
              </div>
            </SheetHeader>

            <div className="space-y-5 p-4">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-[8px] border p-3">
                  <p className="text-[11px] text-muted-foreground">Pedidos</p>
                  <p className="mt-1 text-lg font-semibold">{customer.ordersCount}</p>
                </div>
                <div className="rounded-[8px] border p-3">
                  <p className="text-[11px] text-muted-foreground">Total gasto</p>
                  <p className="mt-1 text-base font-semibold">
                    {formatBRL(customer.totalSpentCents)}
                  </p>
                </div>
                <div className="rounded-[8px] border p-3">
                  <p className="text-[11px] text-muted-foreground">Ticket médio</p>
                  <p className="mt-1 text-base font-semibold">
                    {formatBRL(customer.avgTicketCents)}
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
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
                  <MapPin className="size-3.5 text-primary" />
                  Endereços ({customer.addresses.length})
                </p>
                {customer.addresses.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Nenhum endereço cadastrado.</p>
                ) : (
                  <div className="space-y-2">
                    {customer.addresses.map((addr) => (
                      <div key={addr.id} className="rounded-[8px] border p-2.5 text-xs">
                        <p className="font-medium">
                          {addr.label} {addr.isDefault ? "(Padrão)" : ""}
                        </p>
                        <p className="text-muted-foreground">
                          {addr.street}, {addr.number}
                          {addr.complement ? ` - ${addr.complement}` : ""} ·{" "}
                          {addr.neighborhood}, {addr.city}/{addr.state}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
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
                    {customer.orders.slice(0, 8).map((o) => (
                      <div
                        key={o.id}
                        className="flex items-center justify-between rounded-[8px] border p-2.5 text-xs"
                      >
                        <div>
                          <p className="font-semibold">{o.code}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {formatDateTimeBR(o.createdAt)} · {o.itemsCount} itens
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-semibold">{formatBRL(o.totalCents)}</p>
                          <ProfizaStatusBadge
                            status={o.status}
                            className="mt-1 px-1.5 py-0 text-[10px]"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 border-t pt-4">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-xs"
                  render={<Link href="/whatsapp" />}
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
