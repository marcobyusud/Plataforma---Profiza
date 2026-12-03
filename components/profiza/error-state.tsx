"use client"

import { AlertTriangle, RefreshCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

interface ProfizaErrorStateProps {
  title?: string
  description: string
  onRetry?: () => void
}

export function ProfizaErrorState({
  title = "Não foi possível carregar os dados",
  description,
  onRetry,
}: ProfizaErrorStateProps) {
  return (
    <Card className="rounded-[8px] border-destructive/30 bg-destructive/5">
      <CardContent className="flex flex-col items-center justify-center py-10 text-center">
        <div className="grid size-11 place-items-center rounded-[8px] bg-destructive/10 text-destructive">
          <AlertTriangle className="size-5" />
        </div>
        <p className="mt-3 text-sm font-semibold text-foreground">{title}</p>
        <p className="mt-1 max-w-md text-xs text-muted-foreground">{description}</p>
        {onRetry && (
          <Button variant="outline" size="sm" className="mt-4 gap-1.5" onClick={onRetry}>
            <RefreshCcw className="size-3.5" />
            Tentar novamente
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
