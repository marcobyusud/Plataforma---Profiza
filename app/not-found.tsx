import Link from "next/link"
import { SearchX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"

export default function NotFound() {
  return (
    <main className="grid min-h-svh place-items-center bg-background p-4">
      <Card className="w-full max-w-md rounded-[10px]">
        <CardContent className="flex flex-col items-center py-8 text-center">
          <div className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">
            <SearchX className="size-6" />
          </div>
          <h1 className="mt-4 text-lg font-semibold">Página não encontrada</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            O endereço acessado não existe ou foi movido.
          </p>
          <Button className="mt-5" render={<Link href="/" />}>
            Voltar ao painel
          </Button>
        </CardContent>
      </Card>
    </main>
  )
}
