"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import {
  ArrowLeft,
  KeyRound,
  Loader2,
  LockKeyhole,
  Store,
  UserPlus,
} from "lucide-react"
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

type AuthMode = "login" | "register" | "forgot" | "reset"

export default function LoginPage() {
  const router = useRouter()
  const { refresh } = useAuth()
  const [mode, setMode] = React.useState<AuthMode>(() => {
    if (typeof window === "undefined") return "login"
    const params = new URLSearchParams(window.location.search)
    return params.get("mode") === "reset" && params.get("token") ? "reset" : "login"
  })
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [info, setInfo] = React.useState<string | null>(null)

  const [email, setEmail] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [name, setName] = React.useState("")
  const [companyName, setCompanyName] = React.useState("")
  const [phone, setPhone] = React.useState("")
  const [resetToken, setResetToken] = React.useState(() => {
    if (typeof window === "undefined") return ""
    const params = new URLSearchParams(window.location.search)
    return params.get("mode") === "reset" ? params.get("token") || "" : ""
  })
  const [newPassword, setNewPassword] = React.useState("")

  // Handle ?mode=verify&token=... deep link from transactional verification emails
  React.useEffect(() => {
    if (typeof window === "undefined") return
    const params = new URLSearchParams(window.location.search)
    const urlMode = params.get("mode")
    const token = params.get("token")
    if (urlMode === "verify" && token) {
      void apiFetch<{ message: string }>("/api/auth/verify-email", {
        method: "POST",
        skipAuthRedirect: true,
        body: JSON.stringify({ token }),
      })
        .then((res) => {
          setInfo(res.message)
          toast.success(res.message)
        })
        .catch((err) => {
          setError(
            err instanceof Error ? err.message : "Link de verificação inválido ou expirado."
          )
        })
    }
  }, [])

  const getNextUrl = (fallback = "/") => {
    if (typeof window === "undefined") return fallback
    const params = new URLSearchParams(window.location.search)
    const next = params.get("next")
    if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")) {
      return next
    }
    return fallback
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setInfo(null)
    setLoading(true)
    try {
      const res = await apiFetch<{ defaultRoute?: string }>("/api/auth/login", {
        method: "POST",
        skipAuthRedirect: true,
        body: JSON.stringify({ email, password }),
      })
      const refreshed = await refresh({ force: true })
      toast.success("Login realizado com sucesso!")
      const destination = getNextUrl(res.defaultRoute || refreshed?.defaultRoute || "/")
      router.push(destination)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha na autenticação.")
    } finally {
      setLoading(false)
    }
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setInfo(null)
    setLoading(true)
    try {
      await apiFetch("/api/auth/register", {
        method: "POST",
        skipAuthRedirect: true,
        body: JSON.stringify({ name, email, password, companyName, phone }),
      })
      await refresh({ force: true })
      toast.success("Conta e ambiente criados com sucesso!")
      router.push("/")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível criar a conta.")
    } finally {
      setLoading(false)
    }
  }

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setInfo(null)
    setLoading(true)
    try {
      const res = await apiFetch<{ message: string; devResetToken?: string }>(
        "/api/auth/forgot-password",
        {
          method: "POST",
          skipAuthRedirect: true,
          body: JSON.stringify({ email }),
        }
      )
      setInfo(res.message)
      if (res.devResetToken) {
        setResetToken(res.devResetToken)
      }
      setMode("reset")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao solicitar recuperação.")
    } finally {
      setLoading(false)
    }
  }

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const res = await apiFetch<{ message: string }>("/api/auth/reset-password", {
        method: "POST",
        skipAuthRedirect: true,
        body: JSON.stringify({ token: resetToken, newPassword }),
      })
      toast.success(res.message)
      setInfo(res.message)
      setPassword("")
      setMode("login")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível redefinir a senha.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="grid min-h-svh place-items-center bg-background px-4 py-8">
      <Card className="w-full max-w-[400px] rounded-[8px] shadow-[0_12px_40px_rgba(15,23,42,0.08)]">
        <CardHeader className="items-center text-center">
          <div className="grid size-11 place-items-center rounded-[8px] bg-primary text-primary-foreground shadow-sm">
            <Store className="size-5" />
          </div>
          <CardTitle className="mt-3 text-xl">Profiza</CardTitle>
          <CardDescription>
            {mode === "login" && "Entre na sua conta para gerenciar sua operação"}
            {mode === "register" && "Cadastre seu estabelecimento no Profiza SaaS"}
            {mode === "forgot" && "Informe seu e-mail para recuperar o acesso"}
            {mode === "reset" && "Defina uma nova senha segura para sua conta"}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {error && (
            <div className="rounded-[8px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
          {info && (
            <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
              {info}
            </div>
          )}

          {mode === "login" && (
            <form className="space-y-4" onSubmit={handleLogin}>
              <div className="space-y-1.5">
                <label htmlFor="email" className="text-xs font-medium">
                  E-mail
                </label>
                <Input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="seu@estabelecimento.com.br"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="password" className="text-xs font-medium">
                    Senha
                  </label>
                  <Button
                    variant="link"
                    size="xs"
                    type="button"
                    className="h-auto px-0 text-xs"
                    onClick={() => {
                      setError(null)
                      setMode("forgot")
                    }}
                  >
                    Esqueceu a senha?
                  </Button>
                </div>
                <Input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Digite sua senha"
                />
              </div>
              <Button type="submit" className="w-full gap-2" disabled={loading}>
                {loading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <LockKeyhole className="size-4" />
                )}
                Entrar
              </Button>

              <div className="border-t pt-3 text-center text-xs text-muted-foreground">
                Ainda não tem conta?{" "}
                <button
                  type="button"
                  className="font-medium text-primary hover:underline"
                  onClick={() => {
                    setError(null)
                    setMode("register")
                  }}
                >
                  Criar estabelecimento
                </button>
              </div>
            </form>
          )}

          {mode === "register" && (
            <form className="space-y-3" onSubmit={handleRegister}>
              <div className="space-y-1">
                <label className="text-xs font-medium">Nome do estabelecimento</label>
                <Input
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Ex.: Hamburgueria Central"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Seu nome completo</label>
                <Input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex.: Maria Silva"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">E-mail</label>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="contato@empresa.com.br"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Telefone / WhatsApp</label>
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+55 11 99999-0000"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Senha (mínimo 8 caracteres)</label>
                <Input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Crie uma senha forte"
                />
              </div>
              <Button type="submit" className="w-full gap-2" disabled={loading}>
                {loading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <UserPlus className="size-4" />
                )}
                Criar conta
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full gap-1.5 text-xs"
                onClick={() => {
                  setError(null)
                  setMode("login")
                }}
              >
                <ArrowLeft className="size-3.5" />
                Voltar para login
              </Button>
            </form>
          )}

          {mode === "forgot" && (
            <form className="space-y-4" onSubmit={handleForgot}>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">E-mail cadastrado</label>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="seu@estabelecimento.com.br"
                />
              </div>
              <Button type="submit" className="w-full gap-2" disabled={loading}>
                {loading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <KeyRound className="size-4" />
                )}
                Enviar instruções
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full gap-1.5 text-xs"
                onClick={() => {
                  setError(null)
                  setMode("login")
                }}
              >
                <ArrowLeft className="size-3.5" />
                Voltar para login
              </Button>
            </form>
          )}

          {mode === "reset" && (
            <form className="space-y-4" onSubmit={handleReset}>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Token de recuperação</label>
                <Input
                  required
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  placeholder="Cole o token recebido"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Nova senha</label>
                <Input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo 8 caracteres"
                />
              </div>
              <Button type="submit" className="w-full gap-2" disabled={loading}>
                {loading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <KeyRound className="size-4" />
                )}
                Redefinir senha
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="w-full gap-1.5 text-xs"
                onClick={() => setMode("login")}
              >
                <ArrowLeft className="size-3.5" />
                Voltar para login
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  )
}
