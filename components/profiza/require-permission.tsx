"use client"

import Link from "next/link"
import { ShieldAlert, WifiOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { useAuth } from "@/hooks/use-auth"

interface RequirePermissionProps {
  permission?: string
  anyOf?: string[]
  children: React.ReactNode
}

export function RequirePermission({
  permission,
  anyOf,
  children,
}: RequirePermissionProps) {
  const { user, loading, dbUnavailable, hasPermission, hasAnyPermission, refresh } =
    useAuth()

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-[1440px] p-6">
        <ProfizaLoadingState rows={5} />
      </div>
    )
  }

  if (dbUnavailable) {
    return (
      <div className="mx-auto max-w-md p-8">
        <Card className="rounded-[10px]">
          <CardContent className="flex flex-col items-center py-8 text-center">
            <div className="grid size-12 place-items-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <WifiOff className="size-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold">
              Serviço temporariamente indisponível
            </h2>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Não foi possível conectar ao servidor de dados no momento. Tente novamente em instantes.
            </p>
            <Button className="mt-5" onClick={() => void refresh({ force: true })}>
              Tentar reconectar
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const allowed = !user
    ? false
    : permission
      ? hasPermission(permission)
      : anyOf && anyOf.length > 0
        ? hasAnyPermission(anyOf)
        : true

  if (!allowed && user) {
    return (
      <div className="mx-auto max-w-md p-8">
        <Card className="rounded-[10px]">
          <CardContent className="flex flex-col items-center py-8 text-center">
            <div className="grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
              <ShieldAlert className="size-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold">Acesso restrito</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">
              Seu perfil atual não possui permissão para acessar esta área. Fale com o administrador da empresa caso precise de acesso.
            </p>
            <Button
              className="mt-5"
              render={<Link href={user.defaultRoute || "/account"} />}
            >
              Ir para minha tela inicial
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return <>{children}</>
}
