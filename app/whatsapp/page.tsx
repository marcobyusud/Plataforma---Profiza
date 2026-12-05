"use client"

import * as React from "react"
import {
  Archive,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock3,
  FileText,
  FlaskConical,
  Loader2,
  MessageCircle,
  Paperclip,
  QrCode,
  Search,
  Send,
  Settings2,
} from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { ProfizaStatusBadge } from "@/components/profiza/status-badge"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { ProfizaEmptyState } from "@/components/profiza/empty-state"
import { RequirePermission } from "@/components/profiza/require-permission"
import { useDebounce } from "@/hooks/use-debounce"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { useAuth } from "@/hooks/use-auth"
import { useRealtimeEvents } from "@/hooks/use-realtime"
import { apiFetch } from "@/lib/api-client"
import {
  compressImageBeforeUpload,
  openOrDownloadMediaUrl,
} from "@/lib/utils/client-compress"
import { formatFileBytes } from "@/lib/utils/media-validation"
import {
  formatBRL,
  formatPhoneDisplay,
  formatRelativeTime,
  formatTimeBR,
  getInitials,
} from "@/lib/utils/format"

interface ConversationSummary {
  id: string
  customerId: string | null
  customerName: string
  phone: string
  status: string
  unreadCount: number
  lastMessagePreview: string | null
  lastMessageAt: string
  serviceWindowOpen: boolean
  botState: string
}

interface ConversationDetail {
  id: string
  customerName: string
  phone: string
  status: string
  botState: string
  serviceWindowOpen: boolean
  customer: {
    id: string
    name: string
    phone: string
    email: string | null
    segment: string
    createdAt: string
    ordersCount: number
    totalSpentCents: number
  } | null
  messages: Array<{
    id: string
    direction: "INBOUND" | "OUTBOUND"
    messageType: string
    content: string
    mediaUrl: string | null
    mediaFilename: string | null
    deliveryStatus: string
    metadata: Record<string, unknown>
    createdAt: string
  }>
}

interface TemplateItem {
  id: string
  name: string
  category: string
  bodyText: string
}

const SEGMENT_LABELS: Record<string, string> = {
  NEW: "Novo",
  ACTIVE: "Ativo",
  RECURRING: "Recorrente",
  VIP: "VIP",
  INACTIVE: "Inativo",
}

const SHOW_SANDBOX = process.env.NODE_ENV !== "production"

export default function WhatsAppPage() {
  const { user, hasPermission } = useAuth()
  const canSend = hasPermission("whatsapp:send")
  const [conversations, setConversations] = React.useState<ConversationSummary[]>([])
  const [templates, setTemplates] = React.useState<TemplateItem[]>([])
  const [integrationStatus, setIntegrationStatus] = React.useState("NOT_CONFIGURED")
  const [menuSlug, setMenuSlug] = React.useState<string | null>(null)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [detail, setDetail] = React.useState<ConversationDetail | null>(null)
  const [statusFilter, setStatusFilter] = React.useState("OPEN")
  const [search, setSearch] = React.useState(() => {
    if (typeof window === "undefined") return ""
    return new URLSearchParams(window.location.search).get("phone") || ""
  })
  const debouncedSearch = useDebounce(search, 300)
  const [messageText, setMessageText] = React.useState("")
  const [sending, setSending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  // Config dialog
  const [configOpen, setConfigOpen] = React.useState(false)
  const [phoneNumberId, setPhoneNumberId] = React.useState("")
  const [businessAccountId, setBusinessAccountId] = React.useState("")
  const [accessToken, setAccessToken] = React.useState("")
  const [appSecret, setAppSecret] = React.useState("")
  const [verifyToken, setVerifyToken] = React.useState("")
  const [testingConn, setTestingConn] = React.useState(false)

  // Template dialog
  const [templateOpen, setTemplateOpen] = React.useState(false)

  // Sandbox QA webhook simulator dialog
  const [sandboxOpen, setSandboxOpen] = React.useState(false)
  const [simPhone, setSimPhone] = React.useState("+55 11 98888-1048")
  const [simName, setSimName] = React.useState("Sofia Mendes")
  const [simText, setSimText] = React.useState("Olá! Pode me mandar o cardápio?")

  const messagesEndRef = React.useRef<HTMLDivElement | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)

  const loadConversations = React.useCallback(async () => {
    try {
      const sp = new URLSearchParams({ status: statusFilter })
      if (debouncedSearch.trim()) sp.set("search", debouncedSearch.trim())
      const data = await apiFetch<{
        integrationStatus: string
        integrationPublicConfig?: { phoneNumberId?: string; businessAccountId?: string }
        menuSlug?: string | null
        templates: TemplateItem[]
        items: ConversationSummary[]
      }>(`/api/whatsapp/conversations?${sp.toString()}`)

      setError(null)
      setIntegrationStatus(data.integrationStatus)
      setMenuSlug(data.menuSlug ?? null)
      if (data.integrationPublicConfig?.phoneNumberId) {
        setPhoneNumberId((curr) => curr || data.integrationPublicConfig?.phoneNumberId || "")
      }
      if (data.integrationPublicConfig?.businessAccountId) {
        setBusinessAccountId(
          (curr) => curr || data.integrationPublicConfig?.businessAccountId || ""
        )
      }
      setTemplates(data.templates)
      setConversations(data.items)
      setSelectedId((curr) =>
        curr && data.items.some((c) => c.id === curr)
          ? curr
          : data.items[0]?.id ?? null
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar conversas.")
    }
  }, [debouncedSearch, statusFilter])

  const loadDetail = React.useCallback(async (id: string | null) => {
    await Promise.resolve()
    if (!id) {
      setDetail(null)
      return
    }
    try {
      const res = await apiFetch<{ conversation: ConversationDetail }>(
        `/api/whatsapp/conversations/${id}`
      )
      setDetail(res.conversation)
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 50)
    } catch {
      // ignore
    }
  }, [])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadConversations()
    })
    return () => {
      cancelled = true
    }
  }, [loadConversations])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadDetail(selectedId)
    })
    return () => {
      cancelled = true
    }
  }, [selectedId, loadDetail])

  useRealtimeEvents((ev) => {
    if (
      ev.type.startsWith("whatsapp.") ||
      ev.type === "order.created" ||
      ev.type === "order.status_changed" ||
      ev.type === "payment.updated" ||
      ev.type === "customer.updated"
    ) {
      void loadConversations()
      if (selectedId) void loadDetail(selectedId)
    }
  }, Boolean(user))

  const handleSendMessage = async (opts?: {
    content?: string
    messageType?: string
    mediaUrl?: string
    mediaMimeType?: string
    mediaFilename?: string
    templateName?: string
  }) => {
    if (!selectedId) return
    const text = (opts?.content ?? messageText).trim()
    if (!text && !opts?.mediaUrl && !opts?.templateName) return
    setSending(true)
    try {
      const res = await apiFetch<{ deliveryMode: string; providerNote: string | null }>(
        `/api/whatsapp/conversations/${selectedId}`,
        {
          method: "POST",
          body: JSON.stringify({
            content: text,
            messageType: opts?.messageType || "TEXT",
            mediaUrl: opts?.mediaUrl || null,
            mediaMimeType: opts?.mediaMimeType || null,
            mediaFilename: opts?.mediaFilename || null,
            templateName: opts?.templateName || null,
          }),
        }
      )
      if (!opts?.content) setMessageText("")
      if (res.deliveryMode === "LOCAL_CREDENTIALS_MISSING") {
        toast.info(
          "Mensagem registrada no histórico. Configure a Meta Cloud API para envio externo real."
        )
      }
      await Promise.all([loadDetail(selectedId), loadConversations()])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao enviar mensagem.")
    } finally {
      setSending(false)
    }
  }

  const handleFileAttachment = async (file: File | undefined) => {
    if (!file || !selectedId) return
    try {
      const originalBytes = file.size
      const prepared = await compressImageBeforeUpload(file, {
        maxWidth: 1280,
        maxHeight: 1280,
        quality: 0.78,
      })
      const form = new FormData()
      form.append("file", prepared)
      form.append("purpose", "chat")
      const uploaded = await apiFetch<{
        url: string
        filename: string
        mimeType: string
        compressedSize?: number
      }>("/api/uploads", { method: "POST", body: form })

      const msgType = uploaded.mimeType.startsWith("image/")
        ? "IMAGE"
        : uploaded.mimeType.startsWith("audio/")
          ? "AUDIO"
          : "DOCUMENT"

      await handleSendMessage({
        content: uploaded.filename,
        messageType: msgType,
        mediaUrl: uploaded.url,
        mediaMimeType: uploaded.mimeType,
        mediaFilename: uploaded.filename,
      })
      const finalBytes = uploaded.compressedSize ?? prepared.size
      toast.success(
        finalBytes < originalBytes
          ? `Anexo enviado em Base64 (${formatFileBytes(originalBytes)} → ${formatFileBytes(finalBytes)})`
          : `Anexo enviado em Base64 (${formatFileBytes(finalBytes)})`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao enviar anexo.")
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const handleSendMenuLink = async () => {
    if (!detail) return
    const origin =
      typeof window !== "undefined" ? window.location.origin : ""
    const slug = menuSlug || user?.tenantSlug || ""
    if (!slug) {
      toast.error("Configure o slug do E-Cardápio antes de enviar o link.")
      return
    }
    const link = `${origin}/menu/${slug}?conv=${detail.id}`
    await handleSendMessage({
      content: `Olá ${detail.customerName}! Confira nosso E-Cardápio digital e monte seu pedido por aqui:\n${link}`,
    })
  }

  const handleArchiveToggle = async () => {
    if (!detail) return
    const nextArchived = detail.status !== "ARCHIVED"
    try {
      await apiFetch(`/api/whatsapp/conversations/${detail.id}`, {
        method: "PATCH",
        body: JSON.stringify({ archived: nextArchived }),
      })
      toast.success(nextArchived ? "Conversa arquivada." : "Conversa reaberta.")
      await loadConversations()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao atualizar conversa.")
    }
  }

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await apiFetch("/api/whatsapp/config", {
        method: "POST",
        body: JSON.stringify({
          phoneNumberId,
          businessAccountId,
          accessToken,
          appSecret,
          verifyToken,
        }),
      })
      toast.success("Credenciais da Meta Cloud API salvas com criptografia!")
      setConfigOpen(false)
      await loadConversations()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar configuração.")
    }
  }

  const handleTestConnection = async () => {
    setTestingConn(true)
    try {
      const res = await apiFetch<{ connected: boolean; message?: string }>(
        "/api/whatsapp/config"
      )
      if (res.connected) toast.success("Conexão com Meta Cloud API verificada!")
      else toast.warning(res.message || "Integração ainda não conectada.")
      await loadConversations()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao testar conexão.")
    } finally {
      setTestingConn(false)
    }
  }

  const handleSandboxInbound = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const res = await apiFetch<{ botReplies: string[] }>(
        "/api/whatsapp/sandbox/inbound",
        {
          method: "POST",
          body: JSON.stringify({
            fromPhone: simPhone,
            contactName: simName,
            text: simText,
          }),
        }
      )
      toast.success(
        res.botReplies.length > 0
          ? "Mensagem recebida e respondida pelo chatbot!"
          : "Mensagem de teste registrada!"
      )
      setSandboxOpen(false)
      await loadConversations()
      if (selectedId) await loadDetail(selectedId)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro no simulador.")
    }
  }

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <header className="flex h-16 items-center justify-between border-b bg-background px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="md:hidden" />
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold">WhatsApp Business</p>
                <ProfizaStatusBadge
                  status={integrationStatus}
                  className="hidden sm:inline-flex"
                />
              </div>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Inbox unificado + chatbot de E-Cardápio (Meta Cloud API)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v ?? "OPEN")}
            >
              <SelectTrigger className="h-8 w-28">
                <SelectValue>
                  {statusFilter === "OPEN" ? "Abertas" : "Arquivadas"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="OPEN">Abertas</SelectItem>
                <SelectItem value="ARCHIVED">Arquivadas</SelectItem>
              </SelectContent>
            </Select>
            {SHOW_SANDBOX && hasPermission("whatsapp:manage") && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setSandboxOpen(true)}
              >
                <FlaskConical className="size-3.5" />
                <span className="hidden sm:inline">Testar fluxo</span>
              </Button>
            )}
            {hasPermission("whatsapp:manage") && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setConfigOpen(true)}
              >
                <Settings2 className="size-3.5" />
                <span className="hidden sm:inline">Meta API</span>
              </Button>
            )}
          </div>
        </header>

        <RequirePermission permission="whatsapp:read">
        {error ? (
          <div className="p-6">
            <ProfizaErrorState
              description={error}
              onRetry={() => void loadConversations()}
            />
          </div>
        ) : (
          <main className="grid h-[calc(100svh-64px)] grid-cols-1 overflow-hidden md:grid-cols-[300px_minmax(320px,1fr)] xl:grid-cols-[300px_minmax(380px,1fr)_280px]">
            {/* Conversations List */}
            <aside
              className={`${
                selectedId ? "hidden md:flex" : "flex"
              } min-h-0 flex-col border-r bg-card`}
            >
              <div className="border-b p-3">
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="h-9 pl-8"
                    placeholder="Buscar conversas"
                  />
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {conversations.length === 0 ? (
                  <div className="p-4">
                    <ProfizaEmptyState
                      icon={MessageCircle}
                      title="Nenhuma conversa"
                      description="As conversas recebidas via WhatsApp aparecerão aqui."
                    />
                  </div>
                ) : (
                  conversations.map((conv) => {
                    const active = conv.id === selectedId
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => setSelectedId(conv.id)}
                        className={`flex w-full items-center gap-3 border-b px-3 py-3 text-left transition-colors hover:bg-muted/60 ${
                          active ? "bg-primary/5" : "bg-card"
                        }`}
                      >
                        <Avatar className="size-9 shrink-0">
                          <AvatarFallback
                            className={
                              active
                                ? "bg-primary text-primary-foreground"
                                : "bg-secondary text-secondary-foreground"
                            }
                          >
                            {getInitials(conv.customerName)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-[13px] font-semibold">
                              {conv.customerName}
                            </p>
                            <span className="shrink-0 text-[10px] text-muted-foreground">
                              {formatRelativeTime(conv.lastMessageAt)}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2">
                            <p className="truncate text-xs text-muted-foreground">
                              {conv.lastMessagePreview || formatPhoneDisplay(conv.phone)}
                            </p>
                            {conv.unreadCount > 0 && (
                              <Badge className="h-5 min-w-5 justify-center rounded-full px-1 text-[10px]">
                                {conv.unreadCount}
                              </Badge>
                            )}
                          </div>
                        </div>
                      </button>
                    )
                  })
                )}
              </div>
            </aside>

            {/* Chat Thread */}
            <section
              className={`${
                selectedId ? "flex" : "hidden md:flex"
              } min-h-0 flex-col bg-muted/30`}
            >
              {!detail ? (
                <div className="grid flex-1 place-items-center p-6 text-center text-xs text-muted-foreground">
                  Selecione uma conversa à esquerda para visualizar o histórico.
                </div>
              ) : (
                <>
                  <div className="flex h-14 shrink-0 items-center justify-between border-b bg-card px-4">
                    <div className="flex items-center gap-2.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 md:hidden"
                        onClick={() => setSelectedId(null)}
                      >
                        <ArrowLeft className="size-4" />
                      </Button>
                      <Avatar className="size-8">
                        <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">
                          {getInitials(detail.customerName)}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="text-[13px] font-semibold">
                          {detail.customerName}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {detail.serviceWindowOpen ? (
                            <span className="text-emerald-600">
                              Janela 24h aberta
                            </span>
                          ) : (
                            <span className="text-amber-600">
                              Janela 24h encerrada · usar template
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                    {canSend && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                          disabled={!detail.serviceWindowOpen || sending}
                          onClick={() => void handleSendMenuLink()}
                        >
                          <QrCode className="size-3.5" />
                          <span className="hidden sm:inline">Enviar E-Cardápio</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1 text-xs"
                          onClick={() => setTemplateOpen(true)}
                        >
                          <FileText className="size-3.5" />
                          <span className="hidden sm:inline">Templates</span>
                        </Button>
                      </div>
                    )}
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
                    <div className="mx-auto flex max-w-3xl flex-col gap-3">
                      {detail.messages.map((msg) => {
                        const isOut = msg.direction === "OUTBOUND"
                        return (
                          <Bubble
                            key={msg.id}
                            align={isOut ? "end" : "start"}
                            variant={isOut ? "default" : "muted"}
                          >
                            <BubbleContent className="whitespace-pre-wrap break-words">
                              {msg.mediaUrl && msg.messageType === "IMAGE" && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={msg.mediaUrl}
                                  alt={msg.mediaFilename || "Imagem"}
                                  className="mb-2 max-h-56 rounded-md object-cover"
                                />
                              )}
                              {msg.mediaUrl && msg.messageType === "AUDIO" && (
                                <audio
                                  controls
                                  src={msg.mediaUrl}
                                  className="mb-1.5 h-9 max-w-full"
                                />
                              )}
                              {msg.mediaUrl &&
                                msg.messageType !== "IMAGE" &&
                                msg.messageType !== "AUDIO" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openOrDownloadMediaUrl(
                                      msg.mediaUrl!,
                                      msg.mediaFilename
                                    )
                                  }
                                  className="mb-1 inline-flex items-center gap-1 underline"
                                >
                                  <FileText className="size-3.5" />
                                  {msg.mediaFilename || "Baixar anexo"}
                                </button>
                              )}
                              <div>{msg.content}</div>
                            </BubbleContent>
                            <span
                              className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] ${
                                isOut
                                  ? "text-primary-foreground/80"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {formatTimeBR(msg.createdAt)}
                              {isOut &&
                                (msg.deliveryStatus === "READ" ? (
                                  <CheckCheck className="size-3 text-sky-200" />
                                ) : msg.deliveryStatus === "DELIVERED" ? (
                                  <CheckCheck className="size-3" />
                                ) : msg.deliveryStatus === "PENDING" ? (
                                  <Clock3 className="size-3" />
                                ) : (
                                  <Check className="size-3" />
                                ))}
                            </span>
                          </Bubble>
                        )
                      })}
                      <div ref={messagesEndRef} />
                    </div>
                  </div>

                  <div className="shrink-0 border-t bg-card p-3 sm:px-4">
                    <div className="mx-auto flex max-w-3xl items-end gap-2">
                      <label
                        className={`inline-flex size-9 shrink-0 items-center justify-center rounded-md ${
                          canSend && detail.serviceWindowOpen && !sending
                            ? "cursor-pointer hover:bg-muted"
                            : "cursor-not-allowed opacity-50"
                        }`}
                      >
                        <Paperclip className="size-4 text-muted-foreground" />
                        <input
                          ref={fileInputRef}
                          type="file"
                          className="hidden"
                          disabled={!canSend || !detail.serviceWindowOpen || sending}
                          accept="image/*,application/pdf,audio/*"
                          onChange={(e) => void handleFileAttachment(e.target.files?.[0])}
                        />
                      </label>
                      <Input
                        value={messageText}
                        onChange={(e) => setMessageText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && canSend) {
                            e.preventDefault()
                            void handleSendMessage()
                          }
                        }}
                        disabled={!canSend || !detail.serviceWindowOpen || sending}
                        className="h-10 flex-1"
                        placeholder={
                          !canSend
                            ? "Seu perfil tem acesso somente leitura ao WhatsApp"
                            : detail.serviceWindowOpen
                              ? "Escreva uma mensagem..."
                              : "Janela 24h encerrada — clique em Templates para enviar"
                        }
                      />
                      <Button
                        size="icon"
                        className="size-9 shrink-0"
                        disabled={!canSend || sending || !detail.serviceWindowOpen}
                        onClick={() => void handleSendMessage()}
                        aria-label="Enviar mensagem"
                      >
                        {sending ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Send className="size-4" />
                        )}
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </section>

            {/* Customer Context Sidebar */}
            <aside className="hidden min-h-0 flex-col border-l bg-card xl:flex">
              {detail && (
                <div className="p-4">
                  <div className="flex flex-col items-center text-center">
                    <Avatar className="size-16">
                      <AvatarFallback className="bg-primary text-lg font-semibold text-primary-foreground">
                        {getInitials(detail.customerName)}
                      </AvatarFallback>
                    </Avatar>
                    <p className="mt-3 text-sm font-semibold">{detail.customerName}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatPhoneDisplay(detail.phone)}
                    </p>
                    {detail.botState !== "IDLE" && (
                      <Badge variant="secondary" className="mt-2 text-[10px]">
                        Bot: {detail.botState}
                      </Badge>
                    )}
                  </div>
                  <div className="mt-5 space-y-3 border-t pt-4 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Segmento</span>
                      <span className="font-medium">
                        {SEGMENT_LABELS[detail.customer?.segment || "NEW"] ||
                          detail.customer?.segment ||
                          "Novo"}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Total de pedidos</span>
                      <span className="font-medium">
                        {detail.customer?.ordersCount ?? 0}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Total gasto</span>
                      <span className="font-medium">
                        {formatBRL(detail.customer?.totalSpentCents ?? 0)}
                      </span>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    className="mt-5 h-8 w-full gap-2 text-xs"
                    onClick={() => void handleArchiveToggle()}
                  >
                    <Archive className="size-3.5" />
                    {detail.status === "ARCHIVED"
                      ? "Desarquivar conversa"
                      : "Arquivar conversa"}
                  </Button>
                </div>
              )}
            </aside>
          </main>
        )}

        {/* Approved Templates Dialog */}
        <Dialog open={templateOpen} onOpenChange={setTemplateOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Templates aprovados da Meta</DialogTitle>
              <DialogDescription>
                Utilize templates aprovados para iniciar contato ou reabrir conversas fora da janela de 24h.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              {templates.map((t) => (
                <div key={t.id} className="rounded-[8px] border p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{t.name}</span>
                    <Badge variant="secondary">{t.category}</Badge>
                  </div>
                  <p className="mt-1.5 text-muted-foreground">{t.bodyText}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2 h-7 text-xs"
                    onClick={async () => {
                      setTemplateOpen(false)
                      await handleSendMessage({
                        content: t.bodyText,
                        messageType: "TEMPLATE",
                        templateName: t.name,
                      })
                    }}
                  >
                    Enviar template
                  </Button>
                </div>
              ))}
            </div>
          </DialogContent>
        </Dialog>

        {/* Meta Cloud API Config Dialog */}
        <Dialog open={configOpen} onOpenChange={setConfigOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Configurar WhatsApp Business (Meta Cloud API)</DialogTitle>
                <DialogDescription>
                As credenciais são armazenadas com criptografia AES-256-GCM.
                Webhook URL: <code>/api/webhooks/whatsapp/meta</code>
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleSaveConfig}>
              <Input
                required
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
                placeholder="Phone Number ID (ex.: 104839201928374)"
              />
              <Input
                value={businessAccountId}
                onChange={(e) => setBusinessAccountId(e.target.value)}
                placeholder="WhatsApp Business Account ID (WABA)"
              />
              <Input
                required
                type="password"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="Permanent Access Token (System User)"
              />
              <Input
                type="password"
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
                placeholder="App Secret (validação X-Hub-Signature-256)"
              />
              <Input
                value={verifyToken}
                onChange={(e) => setVerifyToken(e.target.value)}
                placeholder="Webhook Verify Token"
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={testingConn}
                  onClick={() => void handleTestConnection()}
                >
                  {testingConn ? "Testando..." : "Testar conexão"}
                </Button>
                <Button type="submit">Salvar credenciais</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* QA Sandbox Inbound Simulator Dialog */}
        <Dialog open={sandboxOpen} onOpenChange={setSandboxOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Simulador de Mensagem Recebida (QA / Sandbox)</DialogTitle>
              <DialogDescription>
                Teste o recebimento de pedidos do E-Cardápio (ex.: enviar &ldquo;cardápio&rdquo;, colar referência <code>PF-XXXXXX</code> ou responder &ldquo;Confirmar&rdquo;) sem depender das credenciais externas da Meta.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleSandboxInbound}>
              <Input
                required
                value={simName}
                onChange={(e) => setSimName(e.target.value)}
                placeholder="Nome do cliente"
              />
              <Input
                required
                value={simPhone}
                onChange={(e) => setSimPhone(e.target.value)}
                placeholder="Telefone (+55 11 98888-1048)"
              />
              <Input
                required
                value={simText}
                onChange={(e) => setSimText(e.target.value)}
                placeholder="Mensagem recebida (ex.: Olá! Quero finalizar... PF-XXXXXX)"
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSandboxOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit">Processar mensagem</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        </RequirePermission>
      </SidebarInset>
    </SidebarProvider>
  )
}
