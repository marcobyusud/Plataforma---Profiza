"use client"

import * as React from "react"
import Link from "next/link"
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  Loader2,
  Monitor,
  Package,
  QrCode,
  ShoppingBag,
  Smartphone,
  Upload,
} from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { ProfizaMetricCard } from "@/components/profiza/metric-card"
import { ProfizaStatusBadge } from "@/components/profiza/status-badge"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { RequirePermission } from "@/components/profiza/require-permission"
import { copyToClipboardSafe } from "@/lib/utils/download"
import { useAuth } from "@/hooks/use-auth"
import { useRealtimeEvents } from "@/hooks/use-realtime"

const MENU_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Rascunho",
  PUBLISHED: "Publicado",
  PAUSED: "Pausado",
  UNAVAILABLE: "Indisponível",
}
import { ProfizaQrCode } from "@/components/profiza/qr-code"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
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
import { apiFetch } from "@/lib/api-client"
import { compressImageBeforeUpload } from "@/lib/utils/client-compress"
import {
  estimateBase64Bytes,
  formatFileBytes,
  isBase64DataUri,
} from "@/lib/utils/media-validation"

interface MenuDashboardData {
  settings: {
    id: string
    slug: string
    title: string
    description: string | null
    logoUrl: string | null
    bannerUrl: string | null
    bannerText: string | null
    accentColor: string
    publicationStatus: string
    openingHoursText: string | null
    whatsappPhone: string
    showCategories: boolean
    publicUrl: string
  }
  metrics: {
    activeProducts: number
    unavailableProducts: number
    categoriesCount: number
    combosCount: number
    digitalMenuOrders: number
    menuViews: number
    cartsStarted: number
    cartsHandedOff: number
    cartsConfirmed: number
    handoffRatePct: number
    conversionRatePct: number
  }
}

const ACCENT_PALETTE = [
  { label: "Azul Profiza", hex: "#2563eb" },
  { label: "Azul Intenso", hex: "#1d4ed8" },
  { label: "Esmeralda", hex: "#059669" },
  { label: "Terracota", hex: "#ea580c" },
  { label: "Carmim", hex: "#dc2626" },
  { label: "Ardósia", hex: "#0f172a" },
]

export default function MenuManagementPage() {
  const { user, hasPermission } = useAuth()
  const canManage = hasPermission("menu:manage")
  const [data, setData] = React.useState<MenuDashboardData | null>(null)
  const [previewNonce, setPreviewNonce] = React.useState(0)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [previewDevice, setPreviewDevice] = React.useState<"mobile" | "desktop">(
    "mobile"
  )

  const [slug, setSlug] = React.useState("")
  const [title, setTitle] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [bannerText, setBannerText] = React.useState("")
  const [logoUrl, setLogoUrl] = React.useState("")
  const [bannerUrl, setBannerUrl] = React.useState("")
  const [accentColor, setAccentColor] = React.useState("#2563eb")
  const [openingHoursText, setOpeningHoursText] = React.useState("")
  const [whatsappPhone, setWhatsappPhone] = React.useState("")
  const [publicationStatus, setPublicationStatus] = React.useState("DRAFT")
  const [showCategories, setShowCategories] = React.useState(true)

  const loadData = React.useCallback(async () => {
    try {
      const res = await apiFetch<MenuDashboardData>("/api/menu-management")
      setError(null)
      setData(res)
      setSlug(res.settings.slug)
      setTitle(res.settings.title)
      setDescription(res.settings.description || "")
      setBannerText(res.settings.bannerText || "")
      setLogoUrl(res.settings.logoUrl || "")
      setBannerUrl(res.settings.bannerUrl || "")
      setAccentColor(res.settings.accentColor || "#2563eb")
      setOpeningHoursText(res.settings.openingHoursText || "")
      setWhatsappPhone(res.settings.whatsappPhone || "")
      setPublicationStatus(res.settings.publicationStatus)
      setShowCategories(res.settings.showCategories)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao carregar gestão do cardápio."
      )
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadData()
    })
    return () => {
      cancelled = true
    }
  }, [loadData])

  // Sync live metrics & preview without overwriting unsaved form fields
  useRealtimeEvents((ev) => {
    if (
      ev.type === "catalog.updated" ||
      ev.type === "stock.updated" ||
      ev.type === "order.created" ||
      ev.type === "order.status_changed" ||
      ev.type === "menu.updated"
    ) {
      void apiFetch<MenuDashboardData>("/api/menu-management")
        .then((res) => {
          setData((prev) => (prev ? { ...prev, metrics: res.metrics } : res))
        })
        .catch(() => undefined)
    }
  }, Boolean(user))

  const uploadAsset = async (
    file: File | undefined,
    setter: (url: string) => void,
    purpose: "logo" | "banner"
  ) => {
    if (!file) return
    try {
      const originalBytes = file.size
      const prepared = await compressImageBeforeUpload(
        file,
        purpose === "logo"
          ? { maxWidth: 512, maxHeight: 512, quality: 0.82 }
          : { maxWidth: 1440, maxHeight: 640, quality: 0.8 }
      )
      const form = new FormData()
      form.append("file", prepared)
      form.append("purpose", purpose)
      const res = await apiFetch<{ url: string; compressedSize?: number }>(
        "/api/uploads",
        {
          method: "POST",
          body: form,
        }
      )
      setter(res.url)
      const finalBytes = res.compressedSize ?? prepared.size
      const savedPct =
        originalBytes > 0
          ? Math.max(0, Math.round(((originalBytes - finalBytes) / originalBytes) * 100))
          : 0
      toast.success(
        savedPct > 5
          ? `Imagem comprimida em Base64 (${formatFileBytes(originalBytes)} → ${formatFileBytes(finalBytes)} · -${savedPct}%)`
          : `Imagem otimizada em Base64 (${formatFileBytes(finalBytes)})`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro no upload.")
    }
  }

  const handleSave = async (overrideStatus?: string) => {
    setSaving(true)
    try {
      await apiFetch("/api/menu-management", {
        method: "PATCH",
        body: JSON.stringify({
          slug,
          title,
          description: description || null,
          bannerText: bannerText || null,
          logoUrl: logoUrl || null,
          bannerUrl: bannerUrl || null,
          accentColor,
          openingHoursText: openingHoursText || null,
          whatsappPhone: whatsappPhone || null,
          publicationStatus: overrideStatus || publicationStatus,
          showCategories,
        }),
      })
      toast.success(
        overrideStatus === "PUBLISHED"
          ? "E-Cardápio publicado com sucesso!"
          : "Configurações do E-Cardápio salvas!"
      )
      await loadData()
      setPreviewNonce((n) => n + 1)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar cardápio.")
    } finally {
      setSaving(false)
    }
  }

  const savedSlug = data?.settings.slug || slug
  const publicUrl =
    typeof window !== "undefined" && savedSlug
      ? `${window.location.origin}/menu/${savedSlug}`
      : data?.settings.publicUrl || ""

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0 bg-background">
        <header className="flex h-16 items-center justify-between border-b px-4 sm:px-6 print:hidden">
          <div className="flex items-center gap-2">
            <SidebarTrigger className="md:hidden" />
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold">Cardápio Digital (E-Cardápio)</p>
                {data && (
                  <ProfizaStatusBadge status={data.settings.publicationStatus} />
                )}
              </div>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Vitrine pública mobile-first integrada ao WhatsApp e pedidos
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {savedSlug && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                render={<Link href={`/menu/${savedSlug}`} target="_blank" />}
              >
                <ExternalLink className="size-3.5" />
                <span className="hidden sm:inline">Abrir cardápio</span>
              </Button>
            )}
            {canManage && (
              <Button
                size="sm"
                disabled={saving}
                onClick={() => void handleSave("PUBLISHED")}
              >
                {saving ? (
                  <Loader2 className="mr-1.5 size-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-1.5 size-4" />
                )}
                Publicar
              </Button>
            )}
          </div>
        </header>

        <RequirePermission permission="menu:read">
        <main className="mx-auto w-full max-w-[1440px] space-y-5 p-4 sm:p-6">
          {error ? (
            <ProfizaErrorState description={error} onRetry={() => void loadData()} />
          ) : loading || !data ? (
            <ProfizaLoadingState rows={4} />
          ) : (
            <>
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 print:hidden">
                <ProfizaMetricCard
                  label="Acessos ao cardápio"
                  value={String(data.metrics.menuViews)}
                  change={`${data.metrics.activeProducts} produtos ativos`}
                  comparisonLabel={`${data.metrics.categoriesCount} categorias`}
                  icon={Eye}
                />
                <ProfizaMetricCard
                  label="Carrinhos iniciados"
                  value={String(data.metrics.cartsStarted)}
                  change={`${data.metrics.cartsHandedOff} encaminhados`}
                  comparisonLabel={`(${data.metrics.handoffRatePct}%)`}
                  icon={ShoppingBag}
                />
                <ProfizaMetricCard
                  label="Pedidos pelo E-Cardápio"
                  value={String(data.metrics.digitalMenuOrders)}
                  change={`Conversão ${data.metrics.conversionRatePct}%`}
                  comparisonLabel="confirmados"
                  icon={CheckCircle2}
                />
                <ProfizaMetricCard
                  label="Catálogo publicado"
                  value={`${data.metrics.activeProducts} itens`}
                  change={`${data.metrics.unavailableProducts} indisponíveis`}
                  comparisonLabel={`${data.metrics.combosCount} combos`}
                  icon={Package}
                />
              </section>

              <Tabs defaultValue="appearance">
                <TabsList className="mb-4">
                  <TabsTrigger value="appearance">Identidade & Publicação</TabsTrigger>
                  <TabsTrigger value="share">Link & QR Code</TabsTrigger>
                  <TabsTrigger value="preview">Preview ao vivo</TabsTrigger>
                </TabsList>

                <TabsContent value="appearance">
                  <div className="grid gap-4 lg:grid-cols-3">
                    <Card className="rounded-[8px] lg:col-span-2">
                      <CardHeader>
                        <CardTitle>Personalização do E-Cardápio</CardTitle>
                        <CardDescription>
                          O catálogo utiliza os mesmos produtos, preços e adicionais do painel Produtos (fonte única de verdade).
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-xs font-medium">
                              Nome exibido no cardápio *
                            </label>
                            <Input
                              value={title}
                              onChange={(e) => setTitle(e.target.value)}
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-medium">
                              Slug da URL (/menu/slug) *
                            </label>
                            <Input
                              value={slug}
                              onChange={(e) => setSlug(e.target.value)}
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-medium">
                              WhatsApp receptor (com DDI/DDD) *
                            </label>
                            <Input
                              value={whatsappPhone}
                              onChange={(e) => setWhatsappPhone(e.target.value)}
                              placeholder="5511999991000"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-medium">
                              Horário de atendimento
                            </label>
                            <Input
                              value={openingHoursText}
                              onChange={(e) => setOpeningHoursText(e.target.value)}
                              placeholder="Seg a Dom · 11h às 23h"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium">
                            Descrição curta do estabelecimento
                          </label>
                          <Textarea
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium">
                            Faixa promocional do banner (opcional)
                          </label>
                          <Input
                            value={bannerText}
                            onChange={(e) => setBannerText(e.target.value)}
                            placeholder="Ex.: Entrega grátis acima de R$ 90"
                          />
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-xs font-medium">Logo</label>
                            {logoUrl && isBase64DataUri(logoUrl) ? (
                              <div className="flex items-center justify-between gap-2 rounded-[8px] border bg-muted/30 p-2">
                                <div className="flex items-center gap-2">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={logoUrl}
                                    alt="Logo"
                                    className="size-9 rounded object-cover"
                                  />
                                  <span className="text-[11px] text-muted-foreground">
                                    Base64 · {formatFileBytes(estimateBase64Bytes(logoUrl))}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1">
                                  <label className="inline-flex h-7 cursor-pointer items-center rounded border bg-background px-2 text-xs hover:bg-muted">
                                    Trocar
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) => {
                                        void uploadAsset(
                                          e.target.files?.[0],
                                          setLogoUrl,
                                          "logo"
                                        )
                                        e.target.value = ""
                                      }}
                                    />
                                  </label>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-xs text-destructive"
                                    onClick={() => setLogoUrl("")}
                                  >
                                    Remover
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex gap-2">
                                <Input
                                  value={logoUrl}
                                  onChange={(e) => setLogoUrl(e.target.value)}
                                  placeholder="URL ou upload"
                                />
                                <label className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-[8px] border px-2.5 hover:bg-muted">
                                  <Upload className="size-4" />
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(e) => {
                                      void uploadAsset(
                                        e.target.files?.[0],
                                        setLogoUrl,
                                        "logo"
                                      )
                                      e.target.value = ""
                                    }}
                                  />
                                </label>
                              </div>
                            )}
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-medium">Banner</label>
                            {bannerUrl && isBase64DataUri(bannerUrl) ? (
                              <div className="flex items-center justify-between gap-2 rounded-[8px] border bg-muted/30 p-2">
                                <div className="flex items-center gap-2">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={bannerUrl}
                                    alt="Banner"
                                    className="h-9 w-16 rounded object-cover"
                                  />
                                  <span className="text-[11px] text-muted-foreground">
                                    Base64 · {formatFileBytes(estimateBase64Bytes(bannerUrl))}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1">
                                  <label className="inline-flex h-7 cursor-pointer items-center rounded border bg-background px-2 text-xs hover:bg-muted">
                                    Trocar
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) => {
                                        void uploadAsset(
                                          e.target.files?.[0],
                                          setBannerUrl,
                                          "banner"
                                        )
                                        e.target.value = ""
                                      }}
                                    />
                                  </label>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-xs text-destructive"
                                    onClick={() => setBannerUrl("")}
                                  >
                                    Remover
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex gap-2">
                                <Input
                                  value={bannerUrl}
                                  onChange={(e) => setBannerUrl(e.target.value)}
                                  placeholder="URL ou upload"
                                />
                                <label className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-[8px] border px-2.5 hover:bg-muted">
                                  <Upload className="size-4" />
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(e) => {
                                      void uploadAsset(
                                        e.target.files?.[0],
                                        setBannerUrl,
                                        "banner"
                                      )
                                      e.target.value = ""
                                    }}
                                  />
                                </label>
                              </div>
                            )}
                          </div>
                        </div>

                        <div>
                          <label className="mb-1.5 block text-xs font-medium">
                            Cor de destaque (paleta acessível Profiza)
                          </label>
                          <div className="flex flex-wrap gap-2">
                            {ACCENT_PALETTE.map((c) => (
                              <button
                                key={c.hex}
                                type="button"
                                onClick={() => setAccentColor(c.hex)}
                                className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs ${
                                  accentColor === c.hex
                                    ? "border-foreground font-semibold ring-2 ring-primary/30"
                                    : ""
                                }`}
                              >
                                <span
                                  className="size-3.5 rounded-full"
                                  style={{ backgroundColor: c.hex }}
                                />
                                {c.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-xs font-medium">
                              Status de publicação
                            </label>
                            <Select
                              value={publicationStatus}
                              onValueChange={(v) => setPublicationStatus(v ?? "DRAFT")}
                            >
                              <SelectTrigger className="w-full" disabled={!canManage}>
                                <SelectValue>
                                  {MENU_STATUS_LABELS[publicationStatus] || publicationStatus}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="DRAFT">Rascunho</SelectItem>
                                <SelectItem value="PUBLISHED">Publicado</SelectItem>
                                <SelectItem value="PAUSED">Pausado</SelectItem>
                                <SelectItem value="UNAVAILABLE">Indisponível</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="flex items-center justify-between rounded-[8px] border px-3 py-2 text-xs">
                            <span>Exibir navegação de categorias</span>
                            <Switch
                              checked={showCategories}
                              onCheckedChange={setShowCategories}
                            />
                          </div>
                        </div>

                        <div className="flex justify-end gap-2 border-t pt-4">
                          <Button
                            variant="outline"
                            size="sm"
                            render={<Link href="/products" />}
                          >
                            Gerenciar produtos & adicionais
                          </Button>
                          {canManage && (
                            <Button
                              size="sm"
                              disabled={saving}
                              onClick={() => void handleSave()}
                            >
                              {saving && (
                                <Loader2 className="mr-1.5 size-4 animate-spin" />
                              )}
                              Salvar alterações
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="rounded-[8px]">
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                          <QrCode className="size-4 text-primary" />
                          Acesso rápido
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="flex flex-col items-center gap-4 text-center">
                        <ProfizaQrCode value={publicUrl} size={176} />
                        <p className="w-full truncate rounded border bg-muted/50 px-3 py-2 font-mono text-xs">
                          {publicUrl}
                        </p>
                        <div className="flex w-full gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex-1 gap-1.5"
                            onClick={() =>
                              void copyToClipboardSafe(
                                publicUrl,
                                "Link do E-Cardápio copiado!"
                              )
                            }
                          >
                            <Copy className="size-3.5" />
                            Copiar link
                          </Button>
                          <Button
                            size="sm"
                            className="flex-1 gap-1.5"
                            render={<Link href={`/menu/${savedSlug}`} target="_blank" />}
                          >
                            <ExternalLink className="size-3.5" />
                            Visualizar
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>

                <TabsContent value="share">
                  <Card className="mx-auto max-w-md rounded-[8px]">
                    <CardHeader className="text-center">
                      <CardTitle>{title}</CardTitle>
                      <CardDescription>
                        Aponte a câmera do celular para acessar nosso E-Cardápio digital
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col items-center gap-4">
                      <ProfizaQrCode value={publicUrl} size={220} />
                      <p className="font-mono text-xs text-muted-foreground">
                        {publicUrl}
                      </p>
                      <div className="flex gap-2 print:hidden">
                        <Button
                          variant="outline"
                          onClick={() =>
                            void copyToClipboardSafe(publicUrl, "Link copiado!")
                          }
                        >
                          Copiar URL
                        </Button>
                        <Button onClick={() => window.print()}>
                          Imprimir placa QR Code
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </TabsContent>

                <TabsContent value="preview" className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-muted-foreground">
                      Pré-visualização interativa sem necessidade de publicação
                    </p>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant={previewDevice === "mobile" ? "default" : "outline"}
                        className="h-8 gap-1.5 text-xs"
                        onClick={() => setPreviewDevice("mobile")}
                      >
                        <Smartphone className="size-3.5" />
                        Mobile (390px)
                      </Button>
                      <Button
                        size="sm"
                        variant={previewDevice === "desktop" ? "default" : "outline"}
                        className="h-8 gap-1.5 text-xs"
                        onClick={() => setPreviewDevice("desktop")}
                      >
                        <Monitor className="size-3.5" />
                        Desktop
                      </Button>
                    </div>
                  </div>
                  <div className="flex justify-center rounded-xl border bg-muted/40 p-4">
                    <iframe
                      key={`${savedSlug}-${previewNonce}`}
                      title="Preview do E-Cardápio"
                      src={`/menu/${savedSlug}?preview=true`}
                      className={`h-[700px] rounded-2xl border bg-background shadow-lg transition-all ${
                        previewDevice === "mobile" ? "w-full max-w-[390px]" : "w-full"
                      }`}
                    />
                  </div>
                </TabsContent>
              </Tabs>
            </>
          )}
        </main>
        </RequirePermission>
      </SidebarInset>
    </SidebarProvider>
  )
}
