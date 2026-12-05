"use client"

import * as React from "react"
import { Eye, Loader2, Search, UserPlus, Users } from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import {
  ProfizaCustomerDetails,
  type CustomerDetailData,
} from "@/components/profiza/customer-details"
import { ProfizaEmptyState } from "@/components/profiza/empty-state"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { ProfizaPagination } from "@/components/profiza/pagination"
import { RequirePermission } from "@/components/profiza/require-permission"
import { useDebounce } from "@/hooks/use-debounce"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
import { useRealtimeEvents } from "@/hooks/use-realtime"
import { apiFetch } from "@/lib/api-client"
import { formatBRL, getInitials } from "@/lib/utils/format"

interface CustomerRow {
  id: string
  name: string
  phone: string
  email: string | null
  segment: string
  tags: string[]
  isBlocked: boolean
  isRecurring: boolean
  ordersCount: number
  unpaidOrdersCount?: number
  pendingBalanceCents?: number
  totalSpentCents: number
  avgTicketCents: number
  lastOrderAt: string | null
}

const SEGMENT_LABELS: Record<string, string> = {
  ALL: "Todos segmentos",
  VIP: "VIP",
  RECURRING: "Recorrente",
  ACTIVE: "Ativo",
  NEW: "Novo",
  INACTIVE: "Inativo",
}

export default function CustomersPage() {
  const { user, hasPermission } = useAuth()
  const [customers, setCustomers] = React.useState<CustomerRow[]>([])
  const [pagination, setPagination] = React.useState({
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 1,
  })
  const [search, setSearch] = React.useState("")
  const debouncedSearch = useDebounce(search, 300)
  const [segment, setSegment] = React.useState("ALL")
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const [detailOpen, setDetailOpen] = React.useState(false)
  const [selectedDetail, setSelectedDetail] =
    React.useState<CustomerDetailData | null>(null)

  const [createOpen, setCreateOpen] = React.useState(false)
  const [editingCustomerId, setEditingCustomerId] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [name, setName] = React.useState("")
  const [phone, setPhone] = React.useState("")
  const [email, setEmail] = React.useState("")
  const [cpf, setCpf] = React.useState("")
  const [notes, setNotes] = React.useState("")
  const [tagsText, setTagsText] = React.useState("")
  const [newSegment, setNewSegment] = React.useState("NEW")
  const [street, setStreet] = React.useState("")
  const [number, setNumber] = React.useState("")
  const [neighborhood, setNeighborhood] = React.useState("")
  const [city, setCity] = React.useState("São Paulo")
  const [stateUf, setStateUf] = React.useState("SP")

  const loadCustomers = React.useCallback(
    async (page = 1) => {
      try {
        const sp = new URLSearchParams({
          page: String(page),
          pageSize: "20",
          segment,
        })
        if (debouncedSearch.trim()) sp.set("search", debouncedSearch.trim())
        const res = await apiFetch<{
          items: CustomerRow[]
          pagination: typeof pagination
        }>(`/api/customers?${sp.toString()}`)
        setError(null)
        setCustomers(res.items)
        setPagination(res.pagination)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Erro ao carregar clientes.")
      } finally {
        setLoading(false)
      }
    },
    [debouncedSearch, segment]
  )

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadCustomers(1)
    })
    return () => {
      cancelled = true
    }
  }, [loadCustomers])

  const openDetail = React.useCallback(async (id: string) => {
    try {
      const res = await apiFetch<{ customer: CustomerDetailData }>(
        `/api/customers/${id}`
      )
      setSelectedDetail(res.customer)
      setDetailOpen(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao abrir cliente.")
    }
  }, [])

  // Real-time sync across orders, payments, customers & WhatsApp
  useRealtimeEvents((ev) => {
    if (
      ev.type === "customer.updated" ||
      ev.type === "order.created" ||
      ev.type === "order.updated" ||
      ev.type === "order.status_changed" ||
      ev.type === "payment.updated" ||
      ev.type === "whatsapp.message"
    ) {
      void loadCustomers(pagination.page)
      if (detailOpen && selectedDetail) {
        void openDetail(selectedDetail.id)
      }
    }
  }, Boolean(user))

  const openCreateModal = () => {
    setEditingCustomerId(null)
    setName("")
    setPhone("")
    setEmail("")
    setCpf("")
    setNotes("")
    setTagsText("")
    setNewSegment("NEW")
    setStreet("")
    setNumber("")
    setNeighborhood("")
    setCity("São Paulo")
    setStateUf("SP")
    setCreateOpen(true)
  }

  const openEditModal = (c: CustomerDetailData) => {
    setEditingCustomerId(c.id)
    setName(c.name)
    setPhone(c.phone)
    setEmail(c.email || "")
    setCpf("")
    setNotes(c.notes || "")
    setTagsText(c.tags.join(", "))
    setNewSegment(c.segment || "NEW")
    setStreet("")
    setNumber("")
    setNeighborhood("")
    setCreateOpen(true)
  }

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const tags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)

      if (editingCustomerId) {
        await apiFetch(`/api/customers/${editingCustomerId}`, {
          method: "PATCH",
          body: JSON.stringify({
            name,
            phone,
            email: email || null,
            ...(cpf.trim() ? { cpf: cpf.trim() } : {}),
            notes: notes || null,
            segment: newSegment,
            tags,
          }),
        })
        toast.success("Dados do cliente atualizados!")
        setCreateOpen(false)
        const updatedId = editingCustomerId
        setEditingCustomerId(null)
        await Promise.all([loadCustomers(pagination.page), openDetail(updatedId)])
      } else {
        await apiFetch("/api/customers", {
          method: "POST",
          body: JSON.stringify({
            name,
            phone,
            email: email || null,
            cpf: cpf || null,
            notes: notes || null,
            segment: newSegment,
            tags,
            ...(street.trim() && number.trim() && neighborhood.trim()
              ? {
                  address: {
                    street,
                    number,
                    neighborhood,
                    city,
                    state: stateUf,
                  },
                }
              : {}),
          }),
        })
        toast.success("Cliente cadastrado com sucesso!")
        setCreateOpen(false)
        setName("")
        setPhone("")
        setEmail("")
        setCpf("")
        setNotes("")
        setTagsText("")
        setStreet("")
        setNumber("")
        setNeighborhood("")
        await loadCustomers(1)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar cliente.")
    } finally {
      setSaving(false)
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
              <p className="text-sm font-semibold">Clientes (CRM)</p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Histórico, segmentação, recorrência e conformidade LGPD
              </p>
            </div>
          </div>
          {hasPermission("customers:write") && (
            <Button size="sm" onClick={openCreateModal}>
              <UserPlus className="size-4" />
              <span className="hidden sm:inline">Adicionar cliente</span>
            </Button>
          )}
        </header>

        <RequirePermission permission="customers:read">
        <main className="mx-auto w-full max-w-[1440px] p-4 sm:p-6">
          {error ? (
            <ProfizaErrorState
              description={error}
              onRetry={() => void loadCustomers(pagination.page)}
            />
          ) : (
            <Card className="overflow-hidden rounded-[8px]">
              <CardHeader className="flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <CardTitle>Base de clientes</CardTitle>
                <div className="flex flex-wrap gap-2">
                  <div className="relative flex-1 sm:w-56 sm:flex-none">
                    <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="h-8 pl-8"
                      placeholder="Buscar nome, e-mail ou telefone"
                    />
                  </div>
                  <Select
                    value={segment}
                    onValueChange={(v) => setSegment(v ?? "ALL")}
                  >
                    <SelectTrigger className="h-8 w-40">
                      <SelectValue>{SEGMENT_LABELS[segment]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(SEGMENT_LABELS).map(([k, v]) => (
                        <SelectItem key={k} value={k}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>
              <CardContent className="px-0 pb-0">
                {loading ? (
                  <div className="p-4">
                    <ProfizaLoadingState rows={5} />
                  </div>
                ) : customers.length === 0 ? (
                  <div className="p-4">
                    <ProfizaEmptyState
                      icon={Users}
                      title="Nenhum cliente encontrado"
                      description="Cadastre manualmente ou aguarde novos pedidos via WhatsApp e E-Cardápio."
                      actionLabel={
                        hasPermission("customers:write")
                          ? "Adicionar cliente"
                          : undefined
                      }
                      onAction={
                        hasPermission("customers:write")
                          ? openCreateModal
                          : undefined
                      }
                    />
                  </div>
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-6">Cliente</TableHead>
                          <TableHead className="hidden sm:table-cell">Telefone</TableHead>
                          <TableHead>Pedidos</TableHead>
                          <TableHead>Total gasto</TableHead>
                          <TableHead className="hidden md:table-cell">
                            Ticket médio
                          </TableHead>
                          <TableHead>Segmento</TableHead>
                          <TableHead className="pr-4 text-right">Ações</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {customers.map((c) => (
                          <TableRow
                            key={c.id}
                            className="cursor-pointer"
                            onClick={() => void openDetail(c.id)}
                          >
                            <TableCell className="pl-6">
                              <div className="flex items-center gap-2.5">
                                <Avatar className="size-8">
                                  <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
                                    {getInitials(c.name)}
                                  </AvatarFallback>
                                </Avatar>
                                <div>
                                  <p className="font-medium">
                                    {c.name}
                                    {c.isBlocked && (
                                      <Badge
                                        variant="destructive"
                                        className="ml-2 text-[10px]"
                                      >
                                        Bloqueado
                                      </Badge>
                                    )}
                                  </p>
                                  <p className="text-xs text-muted-foreground">
                                    {c.email || c.phone}
                                  </p>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="hidden text-muted-foreground sm:table-cell">
                              {c.phone}
                            </TableCell>
                            <TableCell>{c.ordersCount}</TableCell>
                            <TableCell className="font-semibold">
                              <div>{formatBRL(c.totalSpentCents)}</div>
                              {(c.pendingBalanceCents ?? 0) > 0 && (
                                <Badge
                                  variant="outline"
                                  className="mt-0.5 border-amber-300 bg-amber-50 px-1.5 py-0 text-[10px] text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300"
                                >
                                  Devendo {formatBRL(c.pendingBalanceCents ?? 0)}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="hidden text-muted-foreground md:table-cell">
                              {formatBRL(c.avgTicketCents)}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant="outline"
                                className={
                                  c.segment === "VIP"
                                    ? "border-violet-200 bg-violet-50 text-violet-700"
                                    : "border-slate-200 bg-slate-50 text-slate-700"
                                }
                              >
                                {SEGMENT_LABELS[c.segment] || c.segment}
                              </Badge>
                            </TableCell>
                            <TableCell className="pr-4 text-right">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-8"
                                aria-label="Ver detalhes do cliente"
                              >
                                <Eye className="size-4" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <ProfizaPagination
                      page={pagination.page}
                      totalPages={pagination.totalPages}
                      total={pagination.total}
                      onPageChange={(p) => void loadCustomers(p)}
                    />
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </main>
        </RequirePermission>

        {/* Customer Details Drawer */}
        <ProfizaCustomerDetails
          open={detailOpen}
          onOpenChange={setDetailOpen}
          customer={selectedDetail}
          onEdit={hasPermission("customers:write") ? openEditModal : undefined}
          onAddAddress={
            hasPermission("customers:write")
              ? async (c, addr) => {
                  try {
                    await apiFetch(`/api/customers/${c.id}`, {
                      method: "POST",
                      body: JSON.stringify(addr),
                    })
                    toast.success("Endereço adicionado!")
                    await openDetail(c.id)
                  } catch (err) {
                    toast.error(
                      err instanceof Error ? err.message : "Erro ao salvar endereço."
                    )
                    throw err
                  }
                }
              : undefined
          }
          onToggleBlock={
            hasPermission("customers:write")
              ? async (c) => {
                  try {
                    await apiFetch(`/api/customers/${c.id}`, {
                      method: "PATCH",
                      body: JSON.stringify({ isBlocked: !c.isBlocked }),
                    })
                    toast.success(
                      c.isBlocked ? "Cliente desbloqueado." : "Cliente bloqueado."
                    )
                    await openDetail(c.id)
                    await loadCustomers(pagination.page)
                  } catch (err) {
                    toast.error(
                      err instanceof Error
                        ? err.message
                        : "Não foi possível atualizar o status do cliente."
                    )
                  }
                }
              : undefined
          }
          onPayOrder={
            hasPermission("payments:confirm")
              ? async (orderId, method) => {
                  try {
                    await apiFetch(`/api/orders/${orderId}/pay`, {
                      method: "POST",
                      body: JSON.stringify({ method }),
                    })
                    toast.success("Pagamento registrado! Pedido atualizado para Pago.")
                    if (selectedDetail) await openDetail(selectedDetail.id)
                    await loadCustomers(pagination.page)
                  } catch (err) {
                    toast.error(
                      err instanceof Error
                        ? err.message
                        : "Erro ao registrar pagamento."
                    )
                  }
                }
              : undefined
          }
          onExportLgpd={
            hasPermission("customers:lgpd")
              ? async (c) => {
                  try {
                    const data = await apiFetch(`/api/customers/${c.id}/lgpd`)
                    const blob = new Blob([JSON.stringify(data, null, 2)], {
                      type: "application/json",
                    })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement("a")
                    a.href = url
                    a.download = `lgpd-cliente-${c.id.slice(0, 8)}.json`
                    a.click()
                    URL.revokeObjectURL(url)
                    toast.success("Relatório LGPD exportado!")
                  } catch (err) {
                    toast.error(
                      err instanceof Error
                        ? err.message
                        : "Erro ao exportar relatório LGPD."
                    )
                  }
                }
              : undefined
          }
          onAnonymizeLgpd={
            hasPermission("customers:lgpd")
              ? async (c) => {
                  await apiFetch(`/api/customers/${c.id}/lgpd`, {
                    method: "POST",
                    body: JSON.stringify({ reason: "Solicitação de exclusão LGPD" }),
                  })
                  toast.success("Dados pessoais anonimizados conforme LGPD.")
                  setDetailOpen(false)
                  await loadCustomers(pagination.page)
                }
              : undefined
          }
        />

        {/* Create Customer Dialog */}
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {editingCustomerId ? "Editar cliente" : "Novo cliente"}
              </DialogTitle>
              <DialogDescription>
                O telefone é normalizado automaticamente para evitar duplicidade no CRM.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleCreateCustomer}>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nome completo *"
                  className="sm:col-span-2"
                />
                <Input
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Telefone com DDD *"
                />
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="E-mail (opcional)"
                />
                <Input
                  value={cpf}
                  onChange={(e) => setCpf(e.target.value)}
                  placeholder="CPF (somente quando necessário)"
                />
                <Select
                  value={newSegment}
                  onValueChange={(v) => setNewSegment(v ?? "NEW")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>{SEGMENT_LABELS[newSegment]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NEW">Novo</SelectItem>
                    <SelectItem value="ACTIVE">Ativo</SelectItem>
                    <SelectItem value="RECURRING">Recorrente</SelectItem>
                    <SelectItem value="VIP">VIP</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Tags separadas por vírgula (ex.: VIP, Almoço)"
              />
              {!editingCustomerId && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input
                    value={street}
                    onChange={(e) => setStreet(e.target.value)}
                    placeholder="Rua (opcional)"
                    className="sm:col-span-2"
                  />
                  <Input
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                    placeholder="Nº"
                  />
                  <Input
                    value={neighborhood}
                    onChange={(e) => setNeighborhood(e.target.value)}
                    placeholder="Bairro"
                  />
                  <Input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Cidade"
                  />
                  <Input
                    value={stateUf}
                    onChange={(e) => setStateUf(e.target.value)}
                    placeholder="UF"
                  />
                </div>
              )}
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Observações internas e preferências..."
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                  Salvar cliente
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </SidebarInset>
    </SidebarProvider>
  )
}
