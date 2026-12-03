"use client"

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"

export interface RevenuePoint {
  day: string
  revenue: number
  orders?: number
}

const chartConfig = {
  revenue: { label: "Receita (R$)", color: "var(--chart-1)" },
} satisfies ChartConfig

export function ProfizaDashboardChart({
  data = [],
}: {
  data?: RevenuePoint[]
}) {
  if (data.length === 0) {
    return (
      <div className="grid h-[260px] place-items-center rounded-[8px] border border-dashed text-xs text-muted-foreground">
        Nenhuma venda registrada no período selecionado.
      </div>
    )
  }

  return (
    <ChartContainer config={chartConfig} className="h-[260px] min-h-[260px] w-full">
      <BarChart
        accessibilityLayer
        data={data}
        margin={{ left: -8, right: 8, top: 8, bottom: 0 }}
      >
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey="day" axisLine={false} tickLine={false} tickMargin={10} />
        <YAxis
          axisLine={false}
          tickLine={false}
          tickFormatter={(value: number) =>
            value >= 1000 ? `R$${(value / 1000).toFixed(1)}k` : `R$${value}`
          }
        />
        <ChartTooltip
          cursor={{ fill: "var(--muted)" }}
          content={
            <ChartTooltipContent
              formatter={(value) =>
                new Intl.NumberFormat("pt-BR", {
                  style: "currency",
                  currency: "BRL",
                }).format(Number(value))
              }
            />
          }
        />
        <Bar
          dataKey="revenue"
          fill="var(--color-revenue)"
          radius={[4, 4, 0, 0]}
          maxBarSize={38}
        />
      </BarChart>
    </ChartContainer>
  )
}
