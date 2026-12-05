"use client"

import { Clock3, Printer, ShoppingBag } from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ProfizaStatusBadge } from "./status-badge"
import { formatBRL, formatTimeBR, getInitials } from "@/lib/utils/format"

export interface ProfizaOrderSummary {
  id: string
  code: string
  customerName: string
  customerPhone?: string | null
  origin: string
  fulfillmentType: string
  status: string
  paymentMethod: string
  paymentStatus: string
  subtotalCents: number
  deliveryFeeCents: number
  discountCents: number
  totalCents: number
  notes?: string | null
  priority?: number
  ingredientsDeductedAt?: string | null
  createdAt: string
  items: Array<{
    id: string
    productId?: string | null
    productName: string
    variantName?: string | null
    quantity: number
    unitPriceCents: number
    totalCents: number
    modifiers?: Array<{ name: string; priceCents: number; quantity?: number }>
    observations?: string | null
  }>
  payments?: Array<{
    id: string
    method: string
    provider?: string
    status: string
    amountCents: number
    receiptCode: string
    confirmedVia?: string | null
    paidAt: string | null
    createdAt?: string | null
  }>
  recipeIngredients?: Array<{
    ingredientId: string
    name: string
    unitLabel: string
    quantity: number
    stockQty: number
  }>
  statusHistory?: Array<{
    id: string
    fromStatus: string | null
    toStatus: string
    changedByName: string | null
    reason: string | null
    createdAt: string
  }>
  deliveryAddress?: Record<string, string> | null
}

export const ORIGIN_LABELS: Record<string, string> = {
  DIGITAL_MENU: "E-Cardápio",
  WHATSAPP: "WhatsApp",
  WEBSITE: "Site",
  POS: "Balcão",
  PHONE: "Telefone",
}

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  PIX: "Pix",
  CREDIT_CARD: "Cartão de crédito",
  DEBIT_CARD: "Cartão de débito",
  CASH: "Dinheiro",
  ON_DELIVERY: "Na entrega",
  ON_PICKUP: "Na retirada",
}

interface ProfizaOrderCardProps {
  order: ProfizaOrderSummary
  onSelect?: (order: ProfizaOrderSummary) => void
  onPrint?: (order: ProfizaOrderSummary) => void
  actionSlot?: React.ReactNode
}

export function ProfizaOrderCard({
  order,
  onSelect,
  onPrint,
  actionSlot,
}: ProfizaOrderCardProps) {
  const itemsCount = order.items.reduce((s, i) => s + i.quantity, 0)

  return (
    <Card className="rounded-[8px] transition-colors hover:border-primary/40">
      <CardHeader className="flex-row items-start justify-between gap-2 pb-2">
        <div className="flex items-center gap-2.5">
          <Avatar className="size-8">
            <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
              {getInitials(order.customerName)}
            </AvatarFallback>
          </Avatar>
          <div>
            <CardTitle className="text-sm">{order.code}</CardTitle>
            <p className="text-xs text-muted-foreground">{order.customerName}</p>
          </div>
        </div>
        <ProfizaStatusBadge status={order.status} />
      </CardHeader>
      <CardContent className="space-y-3 pt-1">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary" className="text-[11px]">
            {ORIGIN_LABELS[order.origin] ?? order.origin}
          </Badge>
          <span className="inline-flex items-center gap-1">
            <ShoppingBag className="size-3" />
            {itemsCount} {itemsCount === 1 ? "item" : "itens"}
          </span>
          <span className="inline-flex items-center gap-1">
            <Clock3 className="size-3" />
            {formatTimeBR(order.createdAt)}
          </span>
        </div>

        <div className="flex items-center justify-between border-t pt-2.5">
          <div>
            <p className="text-[11px] text-muted-foreground">
              {PAYMENT_METHOD_LABELS[order.paymentMethod] ?? order.paymentMethod}
            </p>
            <p className="text-sm font-semibold">{formatBRL(order.totalCents)}</p>
          </div>
          <div className="flex items-center gap-1.5">
            {onPrint && (
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                onClick={() => onPrint(order)}
                aria-label="Imprimir pedido"
              >
                <Printer className="size-4" />
              </Button>
            )}
            {onSelect && (
              <Button variant="outline" size="sm" className="h-8" onClick={() => onSelect(order)}>
                Detalhes
              </Button>
            )}
          </div>
        </div>
        {actionSlot}
      </CardContent>
    </Card>
  )
}
