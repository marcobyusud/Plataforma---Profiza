"use client"

import { Eye, Printer } from "lucide-react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ProfizaStatusBadge } from "./status-badge"
import {
  ORIGIN_LABELS,
  PAYMENT_METHOD_LABELS,
  type ProfizaOrderSummary,
} from "./order-card"
import { formatBRL, formatTimeBR, getInitials } from "@/lib/utils/format"

interface ProfizaOrderTableProps {
  orders: ProfizaOrderSummary[]
  onSelect: (order: ProfizaOrderSummary) => void
  onPrint?: (order: ProfizaOrderSummary) => void
}

export function ProfizaOrderTable({
  orders,
  onSelect,
  onPrint,
}: ProfizaOrderTableProps) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="pl-6">Pedido</TableHead>
          <TableHead>Cliente</TableHead>
          <TableHead className="hidden lg:table-cell">Canal</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="hidden md:table-cell">Pagamento</TableHead>
          <TableHead className="hidden sm:table-cell">Horário</TableHead>
          <TableHead className="text-right">Total</TableHead>
          <TableHead className="pr-4 text-right">Ações</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.map((order) => {
          const itemsCount = order.items.reduce((s, i) => s + i.quantity, 0)
          return (
            <TableRow
              key={order.id}
              className="cursor-pointer"
              onClick={() => onSelect(order)}
            >
              <TableCell className="pl-6 font-semibold">
                <div>{order.code}</div>
                <div className="text-[11px] font-normal text-muted-foreground">
                  {itemsCount} {itemsCount === 1 ? "item" : "itens"}
                </div>
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <Avatar className="size-7">
                    <AvatarFallback className="bg-secondary text-[10px] font-semibold">
                      {getInitials(order.customerName)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{order.customerName}</p>
                    {order.customerPhone && (
                      <p className="truncate text-[11px] text-muted-foreground">
                        {order.customerPhone}
                      </p>
                    )}
                  </div>
                </div>
              </TableCell>
              <TableCell className="hidden lg:table-cell">
                <Badge variant="secondary" className="text-[11px]">
                  {ORIGIN_LABELS[order.origin] ?? order.origin}
                </Badge>
              </TableCell>
              <TableCell>
                <ProfizaStatusBadge status={order.status} />
              </TableCell>
              <TableCell className="hidden md:table-cell">
                <div className="text-xs font-medium">
                  {PAYMENT_METHOD_LABELS[order.paymentMethod] ?? order.paymentMethod}
                </div>
                <ProfizaStatusBadge
                  status={order.paymentStatus}
                  className="mt-1 px-1.5 py-0 text-[10px]"
                />
              </TableCell>
              <TableCell className="hidden text-muted-foreground sm:table-cell">
                {formatTimeBR(order.createdAt)}
              </TableCell>
              <TableCell className="text-right font-semibold">
                {formatBRL(order.totalCents)}
              </TableCell>
              <TableCell
                className="pr-4 text-right"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="inline-flex items-center gap-1">
                  {onPrint && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      onClick={() => onPrint(order)}
                      aria-label="Imprimir comanda"
                    >
                      <Printer className="size-4" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    onClick={() => onSelect(order)}
                    aria-label="Ver detalhes do pedido"
                  >
                    <Eye className="size-4" />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
