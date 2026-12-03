"use client"

import type { LucideIcon } from "lucide-react"
import { RefreshCcw, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { ProfizaStatusBadge } from "./status-badge"

interface ProfizaIntegrationCardProps {
  title: string
  description: string
  icon: LucideIcon
  status: string
  lastCheckedAt?: string | null
  lastError?: string | null
  onConfigure: () => void
  onTest?: () => void
  testing?: boolean
}

export function ProfizaIntegrationCard({
  title,
  description,
  icon: Icon,
  status,
  lastCheckedAt,
  lastError,
  onConfigure,
  onTest,
  testing,
}: ProfizaIntegrationCardProps) {
  return (
    <Card className="flex flex-col rounded-[8px]">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="grid size-9 place-items-center rounded-[8px] bg-primary/10 text-primary">
            <Icon className="size-4" />
          </div>
          <ProfizaStatusBadge status={status} />
        </div>
        <CardTitle className="mt-2 text-sm">{title}</CardTitle>
        <CardDescription className="text-xs">{description}</CardDescription>
      </CardHeader>
      <CardContent className="mt-auto space-y-3">
        {lastError && (
          <p className="rounded-[6px] border border-red-200 bg-red-50 p-2 text-[11px] text-red-700">
            {lastError}
          </p>
        )}
        {lastCheckedAt && (
          <p className="text-[11px] text-muted-foreground">
            Última verificação: {new Date(lastCheckedAt).toLocaleString("pt-BR")}
          </p>
        )}
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8 flex-1 gap-1.5 text-xs"
            onClick={onConfigure}
          >
            <Settings2 className="size-3.5" />
            Configurar
          </Button>
          {onTest && (
            <Button
              variant="secondary"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              disabled={testing}
              onClick={onTest}
            >
              <RefreshCcw className={`size-3.5 ${testing ? "animate-spin" : ""}`} />
              Testar
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
