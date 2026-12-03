import type { LucideIcon } from "lucide-react"
import { ArrowDownRight, ArrowUpRight } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

interface ProfizaMetricCardProps {
  label: string
  value: string
  change?: string
  trend?: "up" | "down"
  comparisonLabel?: string
  icon: LucideIcon
  loading?: boolean
}

export function ProfizaMetricCard({
  label,
  value,
  change,
  trend = "up",
  comparisonLabel = "vs. período anterior",
  icon: Icon,
  loading = false,
}: ProfizaMetricCardProps) {
  const TrendIcon = trend === "up" ? ArrowUpRight : ArrowDownRight

  return (
    <Card className="rounded-[8px] ring-border shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <CardContent className="flex items-start justify-between gap-4 py-4">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
          {loading ? (
            <Skeleton className="mt-2 h-7 w-28" />
          ) : (
            <p className="mt-2 truncate text-[24px] font-semibold leading-none tracking-tight text-foreground sm:text-[26px]">
              {value}
            </p>
          )}
          {change && !loading && (
            <div className="mt-3 flex items-center gap-1 text-xs">
              <span
                className={
                  trend === "up"
                    ? "flex items-center font-medium text-emerald-600"
                    : "flex items-center font-medium text-red-600"
                }
              >
                <TrendIcon className="size-3.5" />
                {change}
              </span>
              <span className="truncate text-muted-foreground">{comparisonLabel}</span>
            </div>
          )}
        </div>
        <div className="grid size-9 shrink-0 place-items-center rounded-[8px] bg-primary/8 text-primary">
          <Icon className="size-[18px]" />
        </div>
      </CardContent>
    </Card>
  )
}
