"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { CheckCircle2, Loader2, Store, UserPlus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { apiFetch } from "@/lib/api-client"
import { useAuth } from "@/hooks/use-auth"

interface InvitationPreview {
  id: string
  email: string
  role: string
  tenantName: string
  expiresAt: string
  requiresAccountCreation: boolean
}

function AcceptInviteContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { refresh } = useAuth()
  const token = searchParams.get("token") || ""

  const [invite, setInvite] = React.useState<InvitationPreview | null>(null)
  const [loading, setLoading] = React.useState(Boolean(token))
  const [submitting, setSubmitting] = React.useState(false)
  const [error, setError] = React.useState<string | null>(
    token ? null : "Link de convite inválido ou ausente."
  )
  const [name, setName] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [confirmPassword, setConfirmPassword] = React.useState("")

  React.useEffect(() => {
    if (!token) return
    let cancelled = false
    apiFetch<{ invitation: InvitationPreview }>(
      `/api/auth/accept-invite?token=${encodeURIComponent(token)}`,
      { skipAuthRedirect: true }
    )
      .then((res) => {
        if (!cancelled) setInvite(res.invitation)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Convite inválido ou expirado.")
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [token])

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (invite?.requiresAccountCreation) {
      if (password !== confirmPassword) {
        setError("As senhas informadas não coincidem.")
        return
      }
    }
    setSubmitting(true)
    try {
      const res = await apiFetch<{ defaultRoute?: string }>(
        "/api/auth/accept-invite",
        {
          method: "POST",
          skipAuthRedirect: true,
          body: JSON.stringify({
            token,
            ...(invite?.requiresAccountCreation ? { name, password } : {}),
          }),
        }
      )
      await refresh({ force: true })
      toast.success("Convite aceito com sucesso!")
      router.push(res.defaultRoute || "/")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível aceitar o convite.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="grid min-h-svh place-items-center bg-background px-4 py-8">
      <Card className="w-full max-w-[420px] rounded-[10px]">
        <CardHeader className="items-center text-center">
          <div className="grid size-11 place-items-center rounded-[8px] bg-primary text-primary-foreground shadow-sm">
            <Store className="size-5" />
          </div>
          <CardTitle className="mt-3 text-xl">Convite de equipe</CardTitle>
          <CardDescription>
            {invite
              ? `Você foi convidado para ${invite.tenantName}`
              : "Verificando seu link de convite"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" />
              Validando convite...
            </div>
          ) : error && !invite ? (
            <div className="space-y-4 text-center">
              <p className="rounded-[8px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
              <Button variant="outline" render={<Link href="/login" />}>
                Ir para o login
              </Button>
            </div>
          ) : invite ? (
            <form className="space-y-4" onSubmit={handleAccept}>
              {error && (
                <div className="rounded-[8px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {error}
                </div>
              )}
              <div className="rounded-[8px] border bg-muted/40 p-3 text-xs">
                <p>
                  <strong>E-mail:</strong> {invite.email}
                </p>
                <p className="mt-1">
                  <strong>Empresa:</strong> {invite.tenantName}
                </p>
                <p className="mt-1">
                  <strong>Função:</strong> {invite.role}
                </p>
              </div>

              {invite.requiresAccountCreation && (
                <>
                  <div className="space-y-1.5">
                    <label htmlFor="invite-name" className="text-xs font-medium">
                      Seu nome completo
                    </label>
                    <Input
                      id="invite-name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ex.: Ana Paula"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="invite-password" className="text-xs font-medium">
                      Defina sua senha (mín. 8 caracteres)
                    </label>
                    <Input
                      id="invite-password"
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="invite-confirm" className="text-xs font-medium">
                      Confirme sua senha
                    </label>
                    <Input
                      id="invite-confirm"
                      type="password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                </>
              )}

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                ) : invite.requiresAccountCreation ? (
                  <UserPlus className="mr-2 size-4" />
                ) : (
                  <CheckCircle2 className="mr-2 size-4" />
                )}
                Aceitar convite e entrar
              </Button>
            </form>
          ) : null}
        </CardContent>
      </Card>
    </main>
  )
}

export default function AcceptInvitePage() {
  return (
    <React.Suspense
      fallback={
        <main className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </main>
      }
    >
      <AcceptInviteContent />
    </React.Suspense>
  )
}
