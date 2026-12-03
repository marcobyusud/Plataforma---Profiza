"use client"

import * as React from "react"
import { Info, CheckCircle2, AlertTriangle, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

interface ProfizaAlertDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  variant?: "info" | "success" | "warning" | "error"
  actionLabel?: string
}

const variantMap = {
  info: { icon: Info, cls: "bg-blue-50 text-blue-600" },
  success: { icon: CheckCircle2, cls: "bg-emerald-50 text-emerald-600" },
  warning: { icon: AlertTriangle, cls: "bg-amber-50 text-amber-600" },
  error: { icon: XCircle, cls: "bg-red-50 text-red-600" },
}

export function ProfizaAlertDialog({
  open,
  onOpenChange,
  title,
  description,
  variant = "info",
  actionLabel = "Entendi",
}: ProfizaAlertDialogProps) {
  const { icon: Icon, cls } = variantMap[variant]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <div className={`mb-2 grid size-9 place-items-center rounded-[8px] ${cls}`}>
            <Icon className="size-4" />
          </div>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>{actionLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
