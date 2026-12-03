"use client"

import * as React from "react"
import { CalendarDays } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

interface ProfizaCalendarPickerProps {
  value?: Date
  onChange?: (date: Date | undefined) => void
}

export function ProfizaCalendarPicker({
  value,
  onChange,
}: ProfizaCalendarPickerProps = {}) {
  const [internalDate, setInternalDate] = React.useState<Date | undefined>(value)
  const [open, setOpen] = React.useState(false)

  const selectedDate = value !== undefined ? value : internalDate

  const label = selectedDate
    ? selectedDate.toLocaleDateString("pt-BR", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "Selecionar data"

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="outline" size="sm" className="h-9 gap-2" />}
      >
        <CalendarDays className="size-4" />
        <span className="hidden sm:inline">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto p-0">
        <Calendar
          mode="single"
          selected={selectedDate}
          onSelect={(d) => {
            if (onChange) onChange(d)
            else setInternalDate(d)
            if (d) setOpen(false)
          }}
          className="rounded-lg"
          captionLayout="dropdown"
        />
      </PopoverContent>
    </Popover>
  )
}
