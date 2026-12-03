import type { ReactNode } from "react"

import { SidebarTrigger } from "@/components/ui/sidebar"

interface ProfizaPageHeaderProps {
  title: string
  description?: string
  actions?: ReactNode
}

export function ProfizaPageHeader({ title, description, actions }: ProfizaPageHeaderProps) {
  return (
    <header className="flex h-16 items-center justify-between border-b px-4 sm:px-6">
      <div className="flex items-center gap-2">
        <SidebarTrigger className="md:hidden" />
        <div>
          <p className="text-sm font-semibold">{title}</p>
          {description && <p className="hidden text-xs text-muted-foreground sm:block">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  )
}
