import type { LucideIcon } from "lucide-react"

import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"

interface ProfizaEmptyStateProps {
  icon: LucideIcon
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
}

export function ProfizaEmptyState({ icon: Icon, title, description, actionLabel, onAction }: ProfizaEmptyStateProps) {
  return (
    <Card className="grid min-h-48 place-items-center rounded-[8px] border-dashed">
      <CardContent className="flex max-w-sm flex-col items-center text-center">
        <div className="grid size-10 place-items-center rounded-[8px] bg-muted text-muted-foreground"><Icon className="size-5" /></div>
        <p className="mt-3 text-sm font-semibold">{title}</p>
        <p className="mt-1 text-xs text-muted-foreground">{description}</p>
        {actionLabel && onAction && <Button variant="outline" size="sm" className="mt-4" onClick={onAction}>{actionLabel}</Button>}
      </CardContent>
    </Card>
  )
}
