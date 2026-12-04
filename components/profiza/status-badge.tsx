import * as React from "react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import {
  AlertCircle,
  CheckCircle2,
  CircleDashed,
  Clock3,
  CookingPot,
  PauseCircle,
  RefreshCcw,
  Truck,
  XCircle,
} from "lucide-react"

export type ProfizaStatus =
  | "new"
  | "NEW"
  | "AWAITING_CONFIRMATION"
  | "confirmed"
  | "CONFIRMED"
  | "preparing"
  | "PREPARING"
  | "ready"
  | "READY"
  | "delivery"
  | "OUT_FOR_DELIVERY"
  | "completed"
  | "COMPLETED"
  | "cancelled"
  | "CANCELLED"
  | "pending"
  | "PENDING"
  | "PROCESSING"
  | "APPROVED"
  | "PAID"
  | "REJECTED"
  | "FAILED"
  | "REFUNDED"
  | "PARTIALLY_REFUNDED"
  | "CONNECTED"
  | "CONFIGURED"
  | "NOT_CONFIGURED"
  | "ERROR"
  | "PUBLISHED"
  | "DRAFT"
  | "PAUSED"
  | "UNAVAILABLE"

const statusConfig: Record<
  string,
  {
    label: string
    icon: React.ComponentType<{ className?: string }>
    className: string
  }
> = {
  NEW: { label: "Novo", icon: CircleDashed, className: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300" },
  AWAITING_CONFIRMATION: { label: "Aguardando confirmação", icon: Clock3, className: "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-300" },
  CONFIRMED: { label: "Confirmado", icon: CheckCircle2, className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300" },
  PREPARING: { label: "Em preparo", icon: CookingPot, className: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300" },
  READY: { label: "Pronto", icon: CheckCircle2, className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300" },
  OUT_FOR_DELIVERY: { label: "Saiu para entrega", icon: Truck, className: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950/60 dark:text-violet-300" },
  DELIVERY: { label: "Saiu para entrega", icon: Truck, className: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950/60 dark:text-violet-300" },
  COMPLETED: { label: "Concluído", icon: CheckCircle2, className: "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  CANCELLED: { label: "Cancelado", icon: XCircle, className: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300" },
  PENDING: { label: "Pendente", icon: Clock3, className: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300" },
  PROCESSING: { label: "Processando", icon: RefreshCcw, className: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300" },
  APPROVED: { label: "Aprovado", icon: CheckCircle2, className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300" },
  PAID: { label: "Pago", icon: CheckCircle2, className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300" },
  REJECTED: { label: "Recusado", icon: XCircle, className: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300" },
  FAILED: { label: "Falhou", icon: AlertCircle, className: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300" },
  REFUNDED: { label: "Estornado", icon: RefreshCcw, className: "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  PARTIALLY_REFUNDED: { label: "Estorno parcial", icon: RefreshCcw, className: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300" },
  CONNECTED: { label: "Conectado", icon: CheckCircle2, className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300" },
  CONFIGURED: { label: "Configurado", icon: Clock3, className: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300" },
  NOT_CONFIGURED: { label: "Não configurado", icon: AlertCircle, className: "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300" },
  ERROR: { label: "Erro", icon: XCircle, className: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300" },
  PUBLISHED: { label: "Publicado", icon: CheckCircle2, className: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300" },
  DRAFT: { label: "Rascunho", icon: CircleDashed, className: "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  PAUSED: { label: "Pausado", icon: PauseCircle, className: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300" },
  UNAVAILABLE: { label: "Indisponível", icon: XCircle, className: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300" },
}

export function ProfizaStatusBadge({
  status,
  className,
}: {
  status: ProfizaStatus | string
  className?: string
}) {
  const key = status.toUpperCase()
  const config = statusConfig[key] ?? {
    label: status,
    icon: CircleDashed,
    className: "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200",
  }
  const Icon = config.icon

  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5 border px-2 py-0.5 text-xs font-medium",
        config.className,
        className
      )}
    >
      <Icon className="size-3.5" />
      {config.label}
    </Badge>
  )
}
