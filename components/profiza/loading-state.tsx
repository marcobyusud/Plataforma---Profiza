import { Skeleton } from "@/components/ui/skeleton"

export function ProfizaLoadingState({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-label="Carregando">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-3 rounded-[8px] border p-3">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex-1 space-y-2"><Skeleton className="h-3 w-1/3" /><Skeleton className="h-3 w-2/3" /></div>
        </div>
      ))}
    </div>
  )
}
