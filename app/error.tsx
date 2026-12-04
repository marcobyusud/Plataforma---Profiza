"use client"

import * as React from "react"
import Link from "next/link"
import { AlertTriangle, RefreshCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  React.useEffect(() => {
    console.error("[Profiza ErrorBoundary]", error)
  }, [error])

  return (
    <main className="grid min-h-svh place-items-center bg-background p-4">
      <Card className="w-full max-w-md rounded-[10px]">
        <CardContent className="flex flex-col items-center py-8 text-center">
          <div className="grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangle className="size-6" />
          </div>
          <h1 className="mt-4 text-lg font-semibold">Algo inesperado aconteceu</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Ocorreu uma falha ao renderizar esta tela. Você pode tentar novamente ou voltar ao início.
          </p>
          {error.digest && (
            <p className="mt-2 font-mono text-[11px] text-muted-foreground">
              Referência: {error.digest}
            </p>
          )}
          <div className="mt-5 flex gap-2">
            <Button onClick={reset}>
              <RefreshCcw className="size-4" />
              Tentar novamente
            </Button>
            <Button variant="outline" render={<Link href="/" />}>
              Voltar ao início
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  )
}
