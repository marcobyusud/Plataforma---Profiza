"use client"

import * as React from "react"
import { LogOut, Monitor, Shield, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { useAuth } from "@/hooks/use-auth"
import { apiFetch } from "@/lib/api-client"
import { formatDateTimeBR } from "@/lib/utils/format"

interface SessionRow {
  id: string
  deviceName: string | null
  ipAddress: string | null
  lastSeenAt: string
  createdAt: string
  isCurrent: boolean
}

export default function AccountPage() {
  const { user, logout } = useAuth()
  const [sessions, setSessions] = React.useState<SessionRow[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [revokingAll, setRevokingAll] = React.useState(false)

  const loadSessions = React.useCallback(async () => {
    try {
      const res = await apiFetch<{ sessions: SessionRow[] }>("/api/auth/sessions")
      setError(null)
      setSessions(res.sessions)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar sessões.")
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadSessions()
    })
    return () => {
      cancelled = true
    }
  }, [loadSessions])

  const handleRevokeOne = async (sessionId: string) => {
    try {
      await apiFetch("/api/auth/sessions", {
        method: "DELETE",
        body: JSON.stringify({ sessionId }),
      })
      toast.success("Sessão encerrada.")
      await loadSessions()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao encerrar sessão.")
    }
  }

  const handleRevokeOthers = async () => {
    setRevokingAll(true)
    try {
      const res = await apiFetch<{ revokedCount: number }>("/api/auth/sessions", {
        method: "POST",
      })
      toast.success(
        res.revokedCount > 0
          ? `${res.revokedCount} outra(s) sessão(ões) encerrada(s).`
          : "Nenhuma outra sessão ativa encontrada."
      )
      await loadSessions()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao revogar sessões.")
    } finally {
      setRevokingAll(false)
    }
  }

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <header className="flex h-16 items-center justify-between border-b px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="md:hidden" />
            <div>
              <p className="text-sm font-semibold">Minha conta e sessões</p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Dados do seu perfil e dispositivos conectados
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => void logout()}>
            <LogOut className="size-4" />
            Sair
          </Button>
        </header>

        <main className="mx-auto w-full max-w-4xl space-y-4 p-4 sm:p-6">
          <Card className="rounded-[8px]">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Shield className="size-4 text-primary" />
                Perfil autenticado
              </CardTitle>
              <CardDescription>
                Informações do seu acesso na empresa ativa
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <p className="text-xs text-muted-foreground">Nome</p>
                <p className="text-sm font-medium">{user?.name || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">E-mail</p>
                <p className="text-sm font-medium">{user?.email || "—"}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Empresa / Função</p>
                <p className="text-sm font-medium">
                  {user?.tenantName || "—"} · {user?.role || "—"}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-[8px]">
            <CardHeader className="flex-row items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Sessões ativas</CardTitle>
                <CardDescription>
                  Revogue acessos de dispositivos que você não reconhece
                </CardDescription>
              </div>
              {sessions.length > 1 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={revokingAll}
                  onClick={() => void handleRevokeOthers()}
                >
                  Encerrar outras sessões
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-2">
              {error ? (
                <ProfizaErrorState
                  description={error}
                  onRetry={() => void loadSessions()}
                />
              ) : loading ? (
                <ProfizaLoadingState rows={3} />
              ) : sessions.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  Nenhuma sessão ativa registrada.
                </p>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-3 rounded-[8px] border p-3"
                  >
                    <div className="flex items-center gap-3">
                      <Monitor className="size-4 text-muted-foreground" />
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium">
                            {s.deviceName || "Dispositivo Web"}
                          </p>
                          {s.isCurrent && <Badge variant="secondary">Atual</Badge>}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          IP {s.ipAddress || "—"} · Última atividade{" "}
                          {formatDateTimeBR(s.lastSeenAt)}
                        </p>
                      </div>
                    </div>
                    {!s.isCurrent && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive"
                        onClick={() => void handleRevokeOne(s.id)}
                      >
                        <Trash2 className="size-3.5" />
                        Encerrar
                      </Button>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}
