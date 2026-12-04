"use client"

import * as React from "react"
import {
  Building2,
  CreditCard,
  KeyRound,
  Loader2,
  MessageCircle,
  Plus,
  ShieldCheck,
  Store,
  Trash2,
  Users,
} from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { ProfizaIntegrationCard } from "@/components/profiza/integration-card"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { RequirePermission } from "@/components/profiza/require-permission"

const INTEGRATION_LABELS: Record<string, string> = {
  WHATSAPP_CLOUD: "WhatsApp Cloud API",
  MERCADO_PAGO: "Mercado Pago",
  PAGARME: "Pagar.me",
}

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  OWNER: "Proprietário",
  ADMIN: "Administrador",
  MANAGER: "Gerente",
  ATTENDANT: "Atendente",
  KITCHEN: "Operador de cozinha",
  FINANCE: "Financeiro",
}

const PLAN_LABELS: Record<string, string> = {
  STARTER: "Starter",
  PRO: "Pro",
  ENTERPRISE: "Enterprise",
}

const TENANT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Ativa",
  TRIAL: "Período de testes",
  SUSPENDED: "Suspensa",
  CANCELLED: "Cancelada",
}
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useAuth } from "@/hooks/use-auth"
import { apiFetch } from "@/lib/api-client"
import { formatBRL, formatDateTimeBR, parseBRLToCents } from "@/lib/utils/format"

interface WorkspaceData {
  tenant: {
    id: string
    name: string
    slug: string
    email: string
    phone: string | null
    documentCnpj: string | null
    plan: string
    status: string
    brandColor: string
  }
  subscription: {
    plan: string
    status: string
    priceCents: number
    maxStores: number
    maxUsers: number
    currentPeriodEnd: string
  } | null
  stores: Array<{
    id: string
    name: string
    slug: string
    phone: string | null
    whatsappNumber: string | null
    email: string | null
    isOpen: boolean
    deliveryEnabled: boolean
    pickupEnabled: boolean
    deliveryFeeCents: number
    onlineOrdersEnabled: boolean
    lowStockAlerts: boolean
  }>
  members: Array<{
    id: string
    userId: string
    name: string
    email: string
    role: string
    storeName: string
    active: boolean
    lastLoginAt: string | null
  }>
  integrations: Array<{
    id: string
    type: string
    status: string
    lastCheckedAt: string | null
    lastError: string | null
  }>
  roles: Array<{ role: string; label: string; description: string }>
}

interface SessionItem {
  id: string
  deviceName: string | null
  ipAddress: string | null
  lastSeenAt: string
  isCurrent: boolean
}

interface AuditItem {
  id: string
  actorEmail: string | null
  action: string
  entityType: string
  entityId: string | null
  ipAddress: string | null
  createdAt: string
}

interface GlobalTenant {
  id: string
  name: string
  slug: string
  email: string
  plan: string
  status: string
  counts: { stores: number; members: number; orders: number; products: number }
}

export default function AdminPage() {
  const { user, refresh } = useAuth()
  const [workspace, setWorkspace] = React.useState<WorkspaceData | null>(null)
  const [sessions, setSessions] = React.useState<SessionItem[]>([])
  const [auditLogs, setAuditLogs] = React.useState<AuditItem[]>([])
  const [globalTenants, setGlobalTenants] = React.useState<GlobalTenant[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  // Tenant settings form
  const [tenantName, setTenantName] = React.useState("")
  const [tenantEmail, setTenantEmail] = React.useState("")
  const [tenantCnpj, setTenantCnpj] = React.useState("")
  const [saving, setSaving] = React.useState(false)

  // Store modal
  const [storeOpen, setStoreOpen] = React.useState(false)
  const [storeName, setStoreName] = React.useState("")
  const [storeWhatsapp, setStoreWhatsapp] = React.useState("")
  const [storeDeliveryFee, setStoreDeliveryFee] = React.useState("8,90")

  // Invite member modal
  const [memberOpen, setMemberOpen] = React.useState(false)
  const [mName, setMName] = React.useState("")
  const [mEmail, setMEmail] = React.useState("")
  const [mPassword, setMPassword] = React.useState("")
  const [mRole, setMRole] = React.useState("ATTENDANT")

  // Integration modal
  const [intModal, setIntModal] = React.useState<
    "WHATSAPP_CLOUD" | "MERCADO_PAGO" | "PAGARME" | null
  >(null)
  const [intToken, setIntToken] = React.useState("")
  const [intSecondary, setIntSecondary] = React.useState("")
  const [intWebhookSecret, setIntWebhookSecret] = React.useState("")

  // Super Admin create tenant modal
  const [newTenantOpen, setNewTenantOpen] = React.useState(false)
  const [ntName, setNtName] = React.useState("")
  const [ntEmail, setNtEmail] = React.useState("")
  const [ntPlan, setNtPlan] = React.useState("PRO")
  const [ntOwnerName, setNtOwnerName] = React.useState("")
  const [ntOwnerPass, setNtOwnerPass] = React.useState("")

  const isSuperAdmin = Boolean(user?.isSuperAdmin)
  const loadAll = React.useCallback(async () => {
    try {
      const [ws, sess, audit] = await Promise.all([
        apiFetch<WorkspaceData>("/api/admin/workspace"),
        apiFetch<{ sessions: SessionItem[] }>("/api/auth/sessions"),
        apiFetch<{ items: AuditItem[] }>("/api/admin/audit").catch(() => ({
          items: [],
        })),
      ])
      setError(null)
      setWorkspace(ws)
      setTenantName(ws.tenant.name)
      setTenantEmail(ws.tenant.email)
      setTenantCnpj(ws.tenant.documentCnpj || "")
      setSessions(sess.sessions)
      setAuditLogs(audit.items)

      if (isSuperAdmin) {
        const tenantsRes = await apiFetch<{ items: GlobalTenant[] }>(
          "/api/admin/tenants"
        ).catch(() => ({ items: [] }))
        setGlobalTenants(tenantsRes.items)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar administração.")
    } finally {
      setLoading(false)
    }
  }, [isSuperAdmin])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadAll()
    })
    return () => {
      cancelled = true
    }
  }, [loadAll])

  const handleSaveTenant = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await apiFetch("/api/admin/workspace", {
        method: "PATCH",
        body: JSON.stringify({
          name: tenantName,
          email: tenantEmail,
          documentCnpj: tenantCnpj || null,
        }),
      })
      toast.success("Preferências da empresa salvas com sucesso!")
      await Promise.all([loadAll(), refresh()])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar.")
    } finally {
      setSaving(false)
    }
  }

  const handleCreateStore = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await apiFetch("/api/admin/stores", {
        method: "POST",
        body: JSON.stringify({
          name: storeName,
          whatsappNumber: storeWhatsapp || null,
          deliveryFeeCents: parseBRLToCents(storeDeliveryFee),
        }),
      })
      toast.success("Unidade/loja cadastrada!")
      setStoreOpen(false)
      setStoreName("")
      setStoreWhatsapp("")
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar unidade.")
    } finally {
      setSaving(false)
    }
  }

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await apiFetch("/api/admin/members", {
        method: "POST",
        body: JSON.stringify({
          name: mName || undefined,
          email: mEmail,
          password: mPassword || undefined,
          role: mRole,
        }),
      })
      toast.success("Membro adicionado/convidado com sucesso!")
      setMemberOpen(false)
      setMName("")
      setMEmail("")
      setMPassword("")
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao adicionar membro.")
    } finally {
      setSaving(false)
    }
  }

  const handleSaveIntegration = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!intModal) return
    setSaving(true)
    try {
      if (intModal === "WHATSAPP_CLOUD") {
        await apiFetch("/api/whatsapp/config", {
          method: "POST",
          body: JSON.stringify({
            phoneNumberId: intSecondary,
            accessToken: intToken,
            appSecret: intWebhookSecret,
          }),
        })
      } else {
        await apiFetch("/api/admin/integrations/payments", {
          method: "POST",
          body: JSON.stringify({
            provider: intModal,
            accessToken: intToken,
            publicKey: intSecondary,
            webhookSecret: intWebhookSecret,
          }),
        })
      }
      toast.success("Integração salva com criptografia!")
      setIntModal(null)
      setIntToken("")
      setIntSecondary("")
      setIntWebhookSecret("")
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao configurar integração.")
    } finally {
      setSaving(false)
    }
  }

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await apiFetch("/api/admin/tenants", {
        method: "POST",
        body: JSON.stringify({
          name: ntName,
          email: ntEmail,
          plan: ntPlan,
          ownerName: ntOwnerName || undefined,
          ownerPassword: ntOwnerPass || undefined,
        }),
      })
      toast.success("Nova empresa criada com ambiente isolado!")
      setNewTenantOpen(false)
      setNtName("")
      setNtEmail("")
      setNtOwnerName("")
      setNtOwnerPass("")
      await Promise.all([loadAll(), refresh()])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao criar empresa.")
    } finally {
      setSaving(false)
    }
  }

  const getInt = (type: string) =>
    workspace?.integrations.find((i) => i.type === type)

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <header className="flex h-16 items-center justify-between border-b px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="md:hidden" />
            <div>
              <p className="text-sm font-semibold">
                {user?.isSuperAdmin ? "Super Administração & Empresa" : "Administração"}
              </p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Gestão multi-tenant, unidades, equipe RBAC, integrações e auditoria
              </p>
            </div>
          </div>
          {workspace?.subscription && (
            <Badge variant="outline" className="hidden sm:inline-flex">
              Plano {workspace.subscription.plan} ·{" "}
              {formatBRL(workspace.subscription.priceCents)}/mês
            </Badge>
          )}
        </header>

        <RequirePermission
          anyOf={[
            "admin:settings",
            "admin:stores",
            "admin:users",
            "admin:roles",
            "admin:integrations",
            "admin:audit",
            "superadmin:tenants",
          ]}
        >
        <main className="mx-auto w-full max-w-[1440px] p-4 sm:p-6">
          {error ? (
            <ProfizaErrorState description={error} onRetry={() => void loadAll()} />
          ) : loading || !workspace ? (
            <ProfizaLoadingState rows={5} />
          ) : (
            <Tabs defaultValue="stores">
              <TabsList className="mb-4 flex-wrap">
                <TabsTrigger value="stores" className="gap-1.5">
                  <Store className="size-3.5" />
                  Empresa & Lojas
                </TabsTrigger>
                <TabsTrigger value="team" className="gap-1.5">
                  <Users className="size-3.5" />
                  Equipe & RBAC
                </TabsTrigger>
                <TabsTrigger value="integrations" className="gap-1.5">
                  <KeyRound className="size-3.5" />
                  Integrações
                </TabsTrigger>
                <TabsTrigger value="security" className="gap-1.5">
                  <ShieldCheck className="size-3.5" />
                  Sessões & Auditoria
                </TabsTrigger>
                {user?.isSuperAdmin && (
                  <TabsTrigger value="superadmin" className="gap-1.5">
                    <Building2 className="size-3.5" />
                    Super Admin ({globalTenants.length})
                  </TabsTrigger>
                )}
              </TabsList>

              {/* Tab 1: Tenant & Stores */}
              <TabsContent value="stores" className="space-y-4">
                <Card className="rounded-[8px]">
                  <CardHeader>
                    <CardTitle>Dados da empresa</CardTitle>
                    <CardDescription>
                      Ambiente {workspace.tenant.name} ({workspace.tenant.slug})
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form
                      className="grid gap-4 md:grid-cols-3"
                      onSubmit={handleSaveTenant}
                    >
                      <div>
                        <label className="mb-1.5 block text-xs font-medium">
                          Nome fantasia
                        </label>
                        <Input
                          value={tenantName}
                          onChange={(e) => setTenantName(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-medium">
                          E-mail de contato
                        </label>
                        <Input
                          type="email"
                          value={tenantEmail}
                          onChange={(e) => setTenantEmail(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-medium">CNPJ</label>
                        <Input
                          value={tenantCnpj}
                          onChange={(e) => setTenantCnpj(e.target.value)}
                          placeholder="00.000.000/0001-00"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <Button type="submit" size="sm" disabled={saving}>
                          {saving && (
                            <Loader2 className="mr-1.5 size-4 animate-spin" />
                          )}
                          Salvar dados da empresa
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>

                <Card className="rounded-[8px]">
                  <CardHeader className="flex-row items-center justify-between">
                    <div>
                      <CardTitle>Lojas & Unidades ({workspace.stores.length})</CardTitle>
                      <CardDescription>
                        Configurações operacionais de entrega e alertas
                      </CardDescription>
                    </div>
                    <Button size="sm" onClick={() => setStoreOpen(true)}>
                      <Plus className="mr-1 size-4" />
                      Nova unidade
                    </Button>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {workspace.stores.map((s) => (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border p-3.5 text-sm"
                      >
                        <div>
                          <p className="font-semibold">{s.name}</p>
                          <p className="text-xs text-muted-foreground">
                            WhatsApp: {s.whatsappNumber || "Não configurado"} · Taxa
                            entrega: {formatBRL(s.deliveryFeeCents)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-4 text-xs">
                          <label className="flex items-center gap-2">
                            <span>Pedidos online</span>
                            <Switch
                              checked={s.onlineOrdersEnabled}
                              onCheckedChange={async (checked) => {
                                try {
                                  await apiFetch("/api/admin/stores", {
                                    method: "POST",
                                    body: JSON.stringify({
                                      id: s.id,
                                      name: s.name,
                                      onlineOrdersEnabled: checked,
                                    }),
                                  })
                                  toast.success("Preferência atualizada!")
                                  await loadAll()
                                } catch (err) {
                                  toast.error(
                                    err instanceof Error
                                      ? err.message
                                      : "Erro ao atualizar preferência."
                                  )
                                }
                              }}
                            />
                          </label>
                          <label className="flex items-center gap-2">
                            <span>Alerta estoque</span>
                            <Switch
                              checked={s.lowStockAlerts}
                              onCheckedChange={async (checked) => {
                                try {
                                  await apiFetch("/api/admin/stores", {
                                    method: "POST",
                                    body: JSON.stringify({
                                      id: s.id,
                                      name: s.name,
                                      lowStockAlerts: checked,
                                    }),
                                  })
                                  toast.success("Preferência atualizada!")
                                  await loadAll()
                                } catch (err) {
                                  toast.error(
                                    err instanceof Error
                                      ? err.message
                                      : "Erro ao atualizar alerta."
                                  )
                                }
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Tab 2: Team & RBAC */}
              <TabsContent value="team" className="space-y-4">
                <Card className="overflow-hidden rounded-[8px]">
                  <CardHeader className="flex-row items-center justify-between">
                    <div>
                      <CardTitle>Equipe & Controle de Acesso (RBAC)</CardTitle>
                      <CardDescription>
                        Permissões verificadas no servidor em todas as APIs
                      </CardDescription>
                    </div>
                    <Button size="sm" onClick={() => setMemberOpen(true)}>
                      <Plus className="mr-1 size-4" />
                      Adicionar membro
                    </Button>
                  </CardHeader>
                  <CardContent className="px-0 pb-0">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-6">Usuário</TableHead>
                          <TableHead>Função</TableHead>
                          <TableHead className="hidden md:table-cell">Unidade</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {workspace.members.map((m) => (
                          <TableRow key={m.id}>
                            <TableCell className="pl-6">
                              <p className="font-medium">{m.name}</p>
                              <p className="text-xs text-muted-foreground">{m.email}</p>
                            </TableCell>
                            <TableCell>
                              <Select
                                value={m.role}
                                onValueChange={async (nextRole) => {
                                  if (!nextRole) return
                                  try {
                                    await apiFetch("/api/admin/members", {
                                      method: "PATCH",
                                      body: JSON.stringify({
                                        memberId: m.id,
                                        role: nextRole,
                                      }),
                                    })
                                    toast.success("Função atualizada!")
                                    await loadAll()
                                  } catch (err) {
                                    toast.error(
                                      err instanceof Error
                                        ? err.message
                                        : "Erro ao alterar função."
                                    )
                                  }
                                }}
                              >
                                <SelectTrigger className="h-8 w-44">
                                  <SelectValue>
                                    {ROLE_LABELS[m.role] || m.role}
                                  </SelectValue>
                                </SelectTrigger>
                                <SelectContent>
                                  {workspace.roles
                                    .filter(
                                      (r) =>
                                        r.role !== "SUPER_ADMIN" || user?.isSuperAdmin
                                    )
                                    .map((r) => (
                                      <SelectItem key={r.role} value={r.role}>
                                        {r.label}
                                      </SelectItem>
                                    ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                              {m.storeName}
                            </TableCell>
                            <TableCell>
                              <Switch
                                checked={m.active}
                                onCheckedChange={async (checked) => {
                                  try {
                                    await apiFetch("/api/admin/members", {
                                      method: "PATCH",
                                      body: JSON.stringify({
                                        memberId: m.id,
                                        active: checked,
                                      }),
                                    })
                                    toast.success("Status do usuário atualizado.")
                                    await loadAll()
                                  } catch (err) {
                                    toast.error(
                                      err instanceof Error
                                        ? err.message
                                        : "Erro ao alterar status do usuário."
                                    )
                                  }
                                }}
                              />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Tab 3: Integrations */}
              <TabsContent value="integrations">
                <div className="grid gap-4 md:grid-cols-3">
                  <ProfizaIntegrationCard
                    title="WhatsApp Cloud API (Meta)"
                    description="Envio e recebimento oficial de mensagens, templates e chatbot do E-Cardápio. Webhook: /api/webhooks/whatsapp/meta"
                    icon={MessageCircle}
                    status={getInt("WHATSAPP_CLOUD")?.status ?? "NOT_CONFIGURED"}
                    lastCheckedAt={getInt("WHATSAPP_CLOUD")?.lastCheckedAt}
                    lastError={getInt("WHATSAPP_CLOUD")?.lastError}
                    onConfigure={() => setIntModal("WHATSAPP_CLOUD")}
                    onTest={async () => {
                      try {
                        const res = await apiFetch<{ connected: boolean; message?: string }>(
                          "/api/whatsapp/config"
                        )
                        if (res.connected) toast.success("WhatsApp conectado!")
                        else toast.warning(res.message || "Credenciais não configuradas.")
                        await loadAll()
                      } catch (err) {
                        toast.error(
                          err instanceof Error
                            ? err.message
                            : "Erro ao testar conexão com WhatsApp."
                        )
                      }
                    }}
                  />
                  <ProfizaIntegrationCard
                    title="Mercado Pago"
                    description="Pix dinâmico, cartão de crédito e confirmação via webhook assinado. Webhook: /api/webhooks/payments/mercado_pago"
                    icon={CreditCard}
                    status={getInt("MERCADO_PAGO")?.status ?? "NOT_CONFIGURED"}
                    lastCheckedAt={getInt("MERCADO_PAGO")?.lastCheckedAt}
                    lastError={getInt("MERCADO_PAGO")?.lastError}
                    onConfigure={() => setIntModal("MERCADO_PAGO")}
                  />
                  <ProfizaIntegrationCard
                    title="Pagar.me"
                    description="Gateway de pagamentos Pix e Checkout com idempotência. Webhook: /api/webhooks/payments/pagarme"
                    icon={CreditCard}
                    status={getInt("PAGARME")?.status ?? "NOT_CONFIGURED"}
                    lastCheckedAt={getInt("PAGARME")?.lastCheckedAt}
                    lastError={getInt("PAGARME")?.lastError}
                    onConfigure={() => setIntModal("PAGARME")}
                  />
                </div>
              </TabsContent>

              {/* Tab 4: Sessions & Audit Logs */}
              <TabsContent value="security" className="space-y-4">
                <Card className="rounded-[8px]">
                  <CardHeader className="flex-row items-center justify-between gap-2">
                    <CardTitle className="text-sm">Dispositivos e sessões ativas</CardTitle>
                    {sessions.filter((s) => !s.isCurrent).length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs text-destructive hover:text-destructive"
                        onClick={async () => {
                          try {
                            await apiFetch("/api/auth/sessions", { method: "POST" })
                            toast.success("Todas as outras sessões foram encerradas.")
                            await loadAll()
                          } catch (err) {
                            toast.error(
                              err instanceof Error
                                ? err.message
                                : "Não foi possível encerrar outras sessões."
                            )
                          }
                        }}
                      >
                        Encerrar outras sessões
                      </Button>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {sessions.map((s) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between rounded-[8px] border p-3 text-xs"
                      >
                        <div>
                          <p className="font-semibold">
                            {s.deviceName || "Sessão web"}{" "}
                            {s.isCurrent && (
                              <Badge variant="secondary" className="ml-1.5 text-[10px]">
                                Sessão atual
                              </Badge>
                            )}
                          </p>
                          <p className="text-muted-foreground">
                            IP: {s.ipAddress || "—"} · Último acesso:{" "}
                            {formatDateTimeBR(s.lastSeenAt)}
                          </p>
                        </div>
                        {!s.isCurrent && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-destructive"
                            onClick={async () => {
                              try {
                                await apiFetch("/api/auth/sessions", {
                                  method: "DELETE",
                                  body: JSON.stringify({ sessionId: s.id }),
                                })
                                toast.success("Sessão revogada.")
                                await loadAll()
                              } catch (err) {
                                toast.error(
                                  err instanceof Error
                                    ? err.message
                                    : "Erro ao revogar sessão."
                                )
                              }
                            }}
                          >
                            <Trash2 className="mr-1 size-3.5" />
                            Encerrar
                          </Button>
                        )}
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card className="overflow-hidden rounded-[8px]">
                  <CardHeader>
                    <CardTitle className="text-sm">Logs de auditoria</CardTitle>
                  </CardHeader>
                  <CardContent className="px-0 pb-0">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-6">Data</TableHead>
                          <TableHead>Ação</TableHead>
                          <TableHead>Usuário</TableHead>
                          <TableHead>Entidade</TableHead>
                          <TableHead className="pr-6">IP</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {auditLogs.map((log) => (
                          <TableRow key={log.id}>
                            <TableCell className="pl-6 text-xs text-muted-foreground">
                              {formatDateTimeBR(log.createdAt)}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {log.action}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs">
                              {log.actorEmail || "Sistema"}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {log.entityType}
                            </TableCell>
                            <TableCell className="pr-6 text-xs text-muted-foreground">
                              {log.ipAddress || "—"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Tab 5: Super Admin Tenants & Plans */}
              {user?.isSuperAdmin && (
                <TabsContent value="superadmin">
                  <Card className="overflow-hidden rounded-[8px]">
                    <CardHeader className="flex-row items-center justify-between">
                      <div>
                        <CardTitle>Empresas SaaS (Multi-Tenant)</CardTitle>
                        <CardDescription>
                          Administração global de empresas e planos com isolamento preservado
                        </CardDescription>
                      </div>
                      <Button size="sm" onClick={() => setNewTenantOpen(true)}>
                        <Plus className="mr-1 size-4" />
                        Nova empresa
                      </Button>
                    </CardHeader>
                    <CardContent className="px-0 pb-0">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="pl-6">Empresa</TableHead>
                            <TableHead>Plano</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Uso</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {globalTenants.map((t) => (
                            <TableRow key={t.id}>
                              <TableCell className="pl-6">
                                <p className="font-medium">{t.name}</p>
                                <p className="text-xs text-muted-foreground">
                                  {t.email} · /{t.slug}
                                </p>
                              </TableCell>
                              <TableCell>
                                <Select
                                  value={t.plan}
                                  onValueChange={async (plan) => {
                                    if (!plan) return
                                    try {
                                      await apiFetch("/api/admin/tenants", {
                                        method: "PATCH",
                                        body: JSON.stringify({ tenantId: t.id, plan }),
                                      })
                                      toast.success("Plano atualizado!")
                                      await loadAll()
                                    } catch (err) {
                                      toast.error(
                                        err instanceof Error
                                          ? err.message
                                          : "Erro ao atualizar plano."
                                      )
                                    }
                                  }}
                                >
                                  <SelectTrigger className="h-8 w-32">
                                    <SelectValue>
                                      {PLAN_LABELS[t.plan] || t.plan}
                                    </SelectValue>
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="STARTER">Starter</SelectItem>
                                    <SelectItem value="PRO">Pro</SelectItem>
                                    <SelectItem value="ENTERPRISE">Enterprise</SelectItem>
                                  </SelectContent>
                                </Select>
                              </TableCell>
                              <TableCell>
                                <Select
                                  value={t.status}
                                  onValueChange={async (status) => {
                                    if (!status) return
                                    try {
                                      await apiFetch("/api/admin/tenants", {
                                        method: "PATCH",
                                        body: JSON.stringify({ tenantId: t.id, status }),
                                      })
                                      toast.success("Status da empresa atualizado!")
                                      await loadAll()
                                    } catch (err) {
                                      toast.error(
                                        err instanceof Error
                                          ? err.message
                                          : "Erro ao atualizar status da empresa."
                                      )
                                    }
                                  }}
                                >
                                  <SelectTrigger className="h-8 w-36">
                                    <SelectValue>
                                      {TENANT_STATUS_LABELS[t.status] || t.status}
                                    </SelectValue>
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="ACTIVE">Ativa</SelectItem>
                                    <SelectItem value="TRIAL">Período de testes</SelectItem>
                                    <SelectItem value="SUSPENDED">Suspensa</SelectItem>
                                  </SelectContent>
                                </Select>
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground">
                                {t.counts.stores} lojas · {t.counts.members} usuários ·{" "}
                                {t.counts.orders} pedidos
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                </TabsContent>
              )}
            </Tabs>
          )}
        </main>

        {/* Store Dialog */}
        <Dialog open={storeOpen} onOpenChange={setStoreOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Nova unidade / loja</DialogTitle>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleCreateStore}>
              <Input
                required
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                placeholder="Nome da unidade (ex.: Filial Moema)"
              />
              <Input
                value={storeWhatsapp}
                onChange={(e) => setStoreWhatsapp(e.target.value)}
                placeholder="WhatsApp da unidade (5511999990000)"
              />
              <Input
                value={storeDeliveryFee}
                onChange={(e) => setStoreDeliveryFee(e.target.value)}
                placeholder="Taxa de entrega padrão (R$)"
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStoreOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  Cadastrar unidade
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Member Dialog */}
        <Dialog open={memberOpen} onOpenChange={setMemberOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Adicionar membro à equipe</DialogTitle>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleInviteMember}>
              <Input
                required
                value={mName}
                onChange={(e) => setMName(e.target.value)}
                placeholder="Nome do colaborador *"
              />
              <Input
                required
                type="email"
                value={mEmail}
                onChange={(e) => setMEmail(e.target.value)}
                placeholder="E-mail *"
              />
              <Input
                type="password"
                minLength={8}
                value={mPassword}
                onChange={(e) => setMPassword(e.target.value)}
                placeholder="Senha inicial (mínimo 8 caracteres)"
              />
              <Select value={mRole} onValueChange={(v) => setMRole(v ?? "ATTENDANT")}>
                <SelectTrigger className="w-full">
                  <SelectValue>{ROLE_LABELS[mRole] || mRole}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ADMIN">Administrador</SelectItem>
                  <SelectItem value="MANAGER">Gerente</SelectItem>
                  <SelectItem value="ATTENDANT">Atendente</SelectItem>
                  <SelectItem value="KITCHEN">Operador de cozinha</SelectItem>
                  <SelectItem value="FINANCE">Financeiro</SelectItem>
                </SelectContent>
              </Select>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setMemberOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  Salvar membro
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Integration Credentials Dialog */}
        <Dialog
          open={Boolean(intModal)}
          onOpenChange={(o) => {
            if (!o) {
              setIntModal(null)
              setIntToken("")
              setIntSecondary("")
              setIntWebhookSecret("")
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                Configurar {intModal ? INTEGRATION_LABELS[intModal] || intModal : ""}
              </DialogTitle>
              <DialogDescription>
                Credenciais armazenadas com criptografia AES-256-GCM.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleSaveIntegration}>
              <Input
                required={intModal === "WHATSAPP_CLOUD"}
                value={intSecondary}
                onChange={(e) => setIntSecondary(e.target.value)}
                placeholder={
                  intModal === "WHATSAPP_CLOUD"
                    ? "Phone Number ID da Meta *"
                    : "Public Key (opcional)"
                }
              />
              <Input
                required
                type="password"
                value={intToken}
                onChange={(e) => setIntToken(e.target.value)}
                placeholder="Access Token / Secret Key *"
              />
              <Input
                type="password"
                value={intWebhookSecret}
                onChange={(e) => setIntWebhookSecret(e.target.value)}
                placeholder="Webhook Secret (validação HMAC-SHA256)"
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIntModal(null)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  Salvar credenciais
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Super Admin New Tenant Dialog */}
        <Dialog open={newTenantOpen} onOpenChange={setNewTenantOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Criar nova empresa (Tenant)</DialogTitle>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleCreateTenant}>
              <Input
                required
                value={ntName}
                onChange={(e) => setNtName(e.target.value)}
                placeholder="Nome da empresa *"
              />
              <Input
                required
                type="email"
                value={ntEmail}
                onChange={(e) => setNtEmail(e.target.value)}
                placeholder="E-mail do proprietário *"
              />
              <Input
                value={ntOwnerName}
                onChange={(e) => setNtOwnerName(e.target.value)}
                placeholder="Nome do proprietário"
              />
              <Input
                type="password"
                minLength={8}
                value={ntOwnerPass}
                onChange={(e) => setNtOwnerPass(e.target.value)}
                placeholder="Senha inicial do proprietário (mín. 8)"
              />
              <Select value={ntPlan} onValueChange={(v) => setNtPlan(v ?? "PRO")}>
                <SelectTrigger className="w-full">
                  <SelectValue>{PLAN_LABELS[ntPlan] || ntPlan}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="STARTER">STARTER (R$ 149/mês)</SelectItem>
                  <SelectItem value="PRO">PRO (R$ 299/mês)</SelectItem>
                  <SelectItem value="ENTERPRISE">ENTERPRISE (R$ 699/mês)</SelectItem>
                </SelectContent>
              </Select>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setNewTenantOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  Criar empresa
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        </RequirePermission>
      </SidebarInset>
    </SidebarProvider>
  )
}
