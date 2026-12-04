"use client"

import * as React from "react"
import { useParams } from "next/navigation"
import {
  CheckCircle2,
  Clock3,
  Copy,
  ExternalLink,
  Loader2,
  MessageCircle,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Store,
  Trash2,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { apiFetch } from "@/lib/api-client"
import { copyToClipboardSafe } from "@/lib/utils/download"
import { formatBRL } from "@/lib/utils/format"

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  PIX: "Pix",
  CREDIT_CARD: "Cartão de crédito",
  DEBIT_CARD: "Cartão de débito",
  CASH: "Dinheiro",
  ON_DELIVERY: "Pagamento na entrega",
  ON_PICKUP: "Pagamento na retirada",
}

const PUBLICATION_STATUS_LABELS: Record<string, string> = {
  DRAFT: "em rascunho",
  PAUSED: "pausado",
  ARCHIVED: "arquivado",
}

interface PublicProduct {
  id: string
  categoryId: string | null
  name: string
  description: string | null
  imageUrl: string | null
  emoji: string
  priceCents: number
  promoPriceCents: number | null
  effectivePriceCents: number
  available: boolean
  featured: boolean
  prepTimeMinutes: number
  variants: Array<{
    id: string
    groupName: string
    name: string
    priceDeltaCents: number
  }>
  modifierGroups: Array<{
    id: string
    name: string
    description: string | null
    minSelection: number
    maxSelection: number
    required: boolean
    modifiers: Array<{
      id: string
      name: string
      priceDeltaCents: number
      maxQuantity: number
    }>
  }>
}

interface PublicMenuResponse {
  available: boolean
  publicationStatus: string
  store: {
    slug?: string
    title: string
    description: string | null
    logoUrl: string | null
    bannerUrl?: string | null
    bannerText?: string | null
    accentColor: string
    openingHoursText: string | null
    isOpen?: boolean
    deliveryEnabled?: boolean
    pickupEnabled?: boolean
    deliveryFeeCents?: number
    minOrderCents?: number
    whatsappConfigured?: boolean
    showCategories?: boolean
  }
  categories: Array<{ id: string; name: string; description: string | null }>
  products: PublicProduct[]
  combos: Array<{
    id: string
    name: string
    description: string | null
    priceCents: number
    items: Array<{ productId: string; name: string; emoji: string; quantity: number }>
  }>
}

interface PublicCart {
  id: string
  status: string
  fulfillmentType: "DELIVERY" | "PICKUP"
  paymentMethod: string
  customerName: string | null
  customerPhone: string | null
  subtotalCents: number
  feesCents: number
  discountCents: number
  totalCents: number
  items: Array<{
    id: string
    productId: string
    productName: string
    variantName: string | null
    quantity: number
    unitPriceCents: number
    totalCents: number
    observations: string | null
    modifiers: Array<{ id: string; name: string; priceCents: number; quantity: number }>
  }>
}

interface HandoffResult {
  cartId: string
  referenceCode: string
  expiresAt: string
  prefilledMessage: string
  whatsappUrl: string
  whatsappWebUrl: string
}

function getOrCreateSessionId(slug: string): string {
  if (typeof window === "undefined") return "ssr-session"
  const key = `profiza_menu_session_${slug}`
  let id = window.localStorage.getItem(key)
  if (!id) {
    id = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    window.localStorage.setItem(key, id)
  }
  return id
}

export default function PublicMenuPage() {
  const params = useParams<{ slug: string }>()
  const slug = params?.slug || ""

  const [menu, setMenu] = React.useState<PublicMenuResponse | null>(null)
  const [cart, setCart] = React.useState<PublicCart | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [search, setSearch] = React.useState("")
  const [activeCategory, setActiveCategory] = React.useState<string>("all")

  // Product customization modal
  const [customProduct, setCustomProduct] = React.useState<PublicProduct | null>(null)
  const [selectedVariantId, setSelectedVariantId] = React.useState<string | null>(null)
  const [selectedModifiers, setSelectedModifiers] = React.useState<Record<string, boolean>>({})
  const [customQty, setCustomQty] = React.useState(1)
  const [customObs, setCustomObs] = React.useState("")
  const [addingToCart, setAddingToCart] = React.useState(false)

  // Cart drawer & checkout fields
  const [cartOpen, setCartOpen] = React.useState(false)
  const [fulfillmentType, setFulfillmentType] = React.useState<"DELIVERY" | "PICKUP">("DELIVERY")
  const [paymentMethod, setPaymentMethod] = React.useState("PIX")
  const [customerName, setCustomerName] = React.useState("")
  const [customerPhone, setCustomerPhone] = React.useState("")
  const [street, setStreet] = React.useState("")
  const [number, setNumber] = React.useState("")
  const [neighborhood, setNeighborhood] = React.useState("")
  const [submittingHandoff, setSubmittingHandoff] = React.useState(false)
  const [handoff, setHandoff] = React.useState<HandoffResult | null>(null)

  React.useEffect(() => {
    if (!slug) return
    const load = async () => {
      setError(null)
      try {
        const sessionId = getOrCreateSessionId(slug)
        const sp = new URLSearchParams(
          typeof window !== "undefined" ? window.location.search : ""
        )
        const preview = sp.get("preview") === "true"
        const convId = sp.get("conv")

        const menuRes = await apiFetch<PublicMenuResponse>(
          `/api/public/menus/${slug}?sessionId=${encodeURIComponent(sessionId)}${
            preview ? "&preview=true" : ""
          }`,
          { skipAuthRedirect: true }
        )
        setMenu(menuRes)

        if (menuRes.available) {
          const cartRes = await apiFetch<{ cart: PublicCart }>("/api/public/carts", {
            method: "POST",
            skipAuthRedirect: true,
            body: JSON.stringify({
              menuSlug: slug,
              sessionId,
              conversationId: convId || null,
            }),
          })
          setCart(cartRes.cart)
          const deliveryAllowed = menuRes.store.deliveryEnabled !== false
          const pickupAllowed = menuRes.store.pickupEnabled !== false
          const nextFulfillment =
            cartRes.cart.fulfillmentType === "DELIVERY" && !deliveryAllowed && pickupAllowed
              ? "PICKUP"
              : cartRes.cart.fulfillmentType === "PICKUP" && !pickupAllowed && deliveryAllowed
                ? "DELIVERY"
                : cartRes.cart.fulfillmentType
          setFulfillmentType(nextFulfillment)
          setPaymentMethod(cartRes.cart.paymentMethod)
          if (cartRes.cart.customerName) setCustomerName(cartRes.cart.customerName)
          if (cartRes.cart.customerPhone) setCustomerPhone(cartRes.cart.customerPhone)
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Não foi possível carregar o cardápio."
        )
      } finally {
        setLoading(false)
      }
    }
    void load()
  }, [slug])

  const openCustomization = (product: PublicProduct) => {
    setCustomProduct(product)
    setSelectedVariantId(product.variants[0]?.id ?? null)
    const defaults: Record<string, boolean> = {}
    for (const g of product.modifierGroups) {
      if (g.required && g.modifiers[0]) {
        defaults[g.modifiers[0].id] = true
      }
    }
    setSelectedModifiers(defaults)
    setCustomQty(1)
    setCustomObs("")
  }

  const toggleModifier = (groupId: string, modId: string, maxSelection: number) => {
    setSelectedModifiers((prev) => {
      const next = { ...prev }
      if (next[modId]) {
        delete next[modId]
        return next
      }
      const group = customProduct?.modifierGroups.find((g) => g.id === groupId)
      if (!group) return prev
      if (maxSelection === 1) {
        for (const m of group.modifiers) delete next[m.id]
        next[modId] = true
        return next
      }
      const selectedInGroup = group.modifiers.filter((m) => next[m.id]).length
      if (selectedInGroup >= maxSelection) {
        toast.info(`Máximo de ${maxSelection} opções em "${group.name}".`)
        return prev
      }
      next[modId] = true
      return next
    })
  }

  const computedCustomUnitCents = React.useMemo(() => {
    if (!customProduct) return 0
    const variant = customProduct.variants.find((v) => v.id === selectedVariantId)
    let modsCents = 0
    for (const g of customProduct.modifierGroups) {
      for (const m of g.modifiers) {
        if (selectedModifiers[m.id]) modsCents += m.priceDeltaCents
      }
    }
    return customProduct.effectivePriceCents + (variant?.priceDeltaCents ?? 0) + modsCents
  }, [customProduct, selectedModifiers, selectedVariantId])

  const cartSessionHeaders = React.useCallback(
    () => ({ "x-cart-session": getOrCreateSessionId(slug) }),
    [slug]
  )

  const handleAddToCart = async () => {
    if (!customProduct || !cart) return
    setAddingToCart(true)
    try {
      const modifierSelections = Object.keys(selectedModifiers)
        .filter((id) => selectedModifiers[id])
        .map((modifierId) => ({ modifierId, quantity: 1 }))

      const res = await apiFetch<{ cart: PublicCart }>(
        `/api/public/carts/${cart.id}/items`,
        {
          method: "POST",
          skipAuthRedirect: true,
          headers: cartSessionHeaders(),
          body: JSON.stringify({
            sessionId: getOrCreateSessionId(slug),
            productId: customProduct.id,
            variantId: selectedVariantId,
            quantity: customQty,
            modifierSelections,
            observations: customObs || null,
          }),
        }
      )
      setCart(res.cart)
      setCustomProduct(null)
      toast.success(`${customProduct.name} adicionado à sacola!`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao adicionar item.")
    } finally {
      setAddingToCart(false)
    }
  }

  const handleAddComboToCart = async (
    combo: PublicMenuResponse["combos"][number]
  ) => {
    if (!cart || combo.items.length === 0) return
    setAddingToCart(true)
    try {
      let latestCart = cart
      for (const item of combo.items) {
        const res = await apiFetch<{ cart: PublicCart }>(
          `/api/public/carts/${cart.id}/items`,
          {
            method: "POST",
            skipAuthRedirect: true,
            headers: cartSessionHeaders(),
            body: JSON.stringify({
              sessionId: getOrCreateSessionId(slug),
              productId: item.productId,
              quantity: item.quantity,
              observations: `Parte do combo: ${combo.name}`,
            }),
          }
        )
        latestCart = res.cart
      }
      setCart(latestCart)
      toast.success(`Itens do combo "${combo.name}" adicionados à sacola!`)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Não foi possível adicionar o combo."
      )
    } finally {
      setAddingToCart(false)
    }
  }

  const updateItemQty = async (itemId: string, nextQty: number) => {
    if (!cart) return
    try {
      const url = `/api/public/carts/${cart.id}/items/${itemId}`
      const res =
        nextQty <= 0
          ? await apiFetch<{ cart: PublicCart }>(url, {
              method: "DELETE",
              skipAuthRedirect: true,
              headers: cartSessionHeaders(),
            })
          : await apiFetch<{ cart: PublicCart }>(url, {
              method: "PATCH",
              skipAuthRedirect: true,
              headers: cartSessionHeaders(),
              body: JSON.stringify({
                sessionId: getOrCreateSessionId(slug),
                quantity: nextQty,
              }),
            })
      setCart(res.cart)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao atualizar sacola.")
    }
  }

  const handleCheckoutWhatsApp = async () => {
    if (!cart || cart.items.length === 0) return
    const minOrderCents = menu?.store.minOrderCents ?? 0
    if (minOrderCents > 0 && cart.subtotalCents < minOrderCents) {
      toast.error(
        `Pedido mínimo de ${formatBRL(minOrderCents)}. Faltam ${formatBRL(
          minOrderCents - cart.subtotalCents
        )}.`
      )
      return
    }
    setSubmittingHandoff(true)
    try {
      // Save delivery/payment preferences on server first
      const updated = await apiFetch<{ cart: PublicCart }>(
        `/api/public/carts/${cart.id}`,
        {
          method: "PATCH",
          skipAuthRedirect: true,
          headers: cartSessionHeaders(),
          body: JSON.stringify({
            sessionId: getOrCreateSessionId(slug),
            fulfillmentType,
            paymentMethod,
            customerName: customerName || null,
            customerPhone: customerPhone || null,
            deliveryAddress:
              fulfillmentType === "DELIVERY" && street
                ? { street, number, neighborhood }
                : null,
          }),
        }
      )
      setCart(updated.cart)

      // Generate secure server-side handoff reference (`PF-XXXXXX`)
      const res = await apiFetch<{ handoff: HandoffResult }>(
        `/api/public/carts/${cart.id}/handoffs`,
        {
          method: "POST",
          skipAuthRedirect: true,
          headers: cartSessionHeaders(),
          body: JSON.stringify({ sessionId: getOrCreateSessionId(slug) }),
        }
      )
      setHandoff(res.handoff)
      setCartOpen(false)
      window.open(res.handoff.whatsappUrl, "_blank", "noopener,noreferrer")
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Não foi possível gerar o encaminhamento ao WhatsApp."
      )
    } finally {
      setSubmittingHandoff(false)
    }
  }

  const filteredProducts = React.useMemo(() => {
    if (!menu) return []
    const q = search.trim().toLowerCase()
    return menu.products.filter((p) => {
      const matchesCat =
        activeCategory === "all" || p.categoryId === activeCategory
      const matchesQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q)
      return matchesCat && matchesQuery
    })
  }, [activeCategory, menu, search])

  const cartItemsCount =
    cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-4">
        <Skeleton className="h-36 w-full rounded-2xl" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-44 rounded-xl" />
          ))}
        </div>
      </div>
    )
  }

  if (error || !menu) {
    return (
      <main className="grid min-h-svh place-items-center bg-background p-6">
        <Card className="max-w-md text-center">
          <CardContent className="space-y-3 py-10">
            <Store className="mx-auto size-10 text-muted-foreground" />
            <h1 className="text-lg font-semibold">Cardápio indisponível</h1>
            <p className="text-sm text-muted-foreground">
              {error || "Este endereço não corresponde a um cardápio ativo."}
            </p>
          </CardContent>
        </Card>
      </main>
    )
  }

  if (!menu.available) {
    return (
      <main className="grid min-h-svh place-items-center bg-background p-6">
        <Card className="max-w-md text-center">
          <CardContent className="space-y-3 py-10">
            <Store className="mx-auto size-10 text-primary" />
            <h1 className="text-lg font-semibold">{menu.store.title}</h1>
            <p className="text-sm text-muted-foreground">
              Nosso cardápio digital está temporariamente{" "}
              {PUBLICATION_STATUS_LABELS[menu.publicationStatus] || "indisponível"}.
              Tente novamente em breve!
            </p>
          </CardContent>
        </Card>
      </main>
    )
  }

  const accent = menu.store.accentColor || "#2563eb"

  return (
    <div className="min-h-svh bg-background pb-24">
      {/* Header & Hero */}
      <header className="border-b bg-card">
        {menu.store.bannerUrl && (
          <div className="h-36 w-full overflow-hidden bg-muted sm:h-48">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={menu.store.bannerUrl}
              alt={menu.store.title}
              className="size-full object-cover"
            />
          </div>
        )}
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4">
          <div className="flex items-center gap-3">
            <div
              className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl text-white shadow-sm"
              style={{ backgroundColor: accent }}
            >
              {menu.store.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={menu.store.logoUrl}
                  alt={menu.store.title}
                  className="size-full object-cover"
                />
              ) : (
                <Store className="size-6" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-bold tracking-tight sm:text-xl">
                  {menu.store.title}
                </h1>
                <Badge
                  variant="outline"
                  className={
                    menu.store.isOpen
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-red-200 bg-red-50 text-red-700"
                  }
                >
                  {menu.store.isOpen ? "Aberto" : "Fechado"}
                </Badge>
              </div>
              {menu.store.description && (
                <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                  {menu.store.description}
                </p>
              )}
              <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                {menu.store.openingHoursText && (
                  <span className="inline-flex items-center gap-1">
                    <Clock3 className="size-3" />
                    {menu.store.openingHoursText}
                  </span>
                )}
                {menu.store.deliveryEnabled !== false && (
                  <span>
                    Entrega: {formatBRL(menu.store.deliveryFeeCents ?? 0)}
                  </span>
                )}
                {(menu.store.minOrderCents ?? 0) > 0 && (
                  <span>
                    Pedido mínimo: {formatBRL(menu.store.minOrderCents ?? 0)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            className="hidden gap-2 sm:inline-flex"
            onClick={() => setCartOpen(true)}
          >
            <ShoppingBag className="size-4" />
            Sacola ({cartItemsCount})
            {cart && cart.totalCents > 0 && (
              <span className="font-semibold">{formatBRL(cart.totalCents)}</span>
            )}
          </Button>
        </div>

        {menu.store.bannerText && (
          <div
            className="px-4 py-2 text-center text-xs font-medium text-white"
            style={{ backgroundColor: accent }}
          >
            {menu.store.bannerText}
          </div>
        )}
      </header>

      {/* Search & Horizontal Categories */}
      <div className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto max-w-6xl space-y-2.5 px-4 py-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-10 rounded-xl pl-9"
              placeholder="Buscar pratos, lanches, bebidas..."
            />
          </div>
          {menu.store.showCategories && menu.categories.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              <Button
                size="sm"
                variant={activeCategory === "all" ? "default" : "secondary"}
                className="h-8 shrink-0 rounded-full px-3.5 text-xs"
                onClick={() => setActiveCategory("all")}
              >
                Todos
              </Button>
              {menu.categories.map((cat) => (
                <Button
                  key={cat.id}
                  size="sm"
                  variant={activeCategory === cat.id ? "default" : "secondary"}
                  className="h-8 shrink-0 rounded-full px-3.5 text-xs"
                  onClick={() => setActiveCategory(cat.id)}
                >
                  {cat.name}
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Handoff Confirmation Banner (PRD 6.11) */}
      {handoff && (
        <div className="mx-auto mt-4 max-w-6xl px-4">
          <Card className="rounded-2xl border-emerald-300 bg-emerald-50/80">
            <CardContent className="space-y-3 p-5">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-emerald-600" />
                <div>
                  <h2 className="text-base font-bold text-emerald-950">
                    Quase lá! Seu pedido está no WhatsApp.
                  </h2>
                  <p className="mt-1 text-xs text-emerald-900/80">
                    Envie a mensagem que já preparamos com a referência{" "}
                    <strong className="font-mono">{handoff.referenceCode}</strong> e
                    confirme os detalhes com nosso atendimento. O pedido só será oficial
                    após sua confirmação na conversa.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
                  render={
                    <a
                      href={handoff.whatsappUrl}
                      target="_blank"
                      rel="noreferrer"
                    />
                  }
                >
                  <MessageCircle className="size-4" />
                  Abrir WhatsApp novamente
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 bg-white"
                  render={
                    <a
                      href={handoff.whatsappWebUrl}
                      target="_blank"
                      rel="noreferrer"
                    />
                  }
                >
                  <ExternalLink className="size-3.5" />
                  WhatsApp Web
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 bg-white"
                  onClick={async () => {
                    const ok = await copyToClipboardSafe(handoff.prefilledMessage)
                    if (ok) {
                      toast.success("Mensagem copiada! Cole no WhatsApp da loja.")
                    } else {
                      toast.error("Não foi possível copiar automaticamente.")
                    }
                  }}
                >
                  <Copy className="size-3.5" />
                  Copiar mensagem
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setHandoff(null)}
                >
                  Voltar ao cardápio
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Catalog Grid */}
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6">
        {menu.store.isOpen === false && (
          <Card className="rounded-xl border-amber-200 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/30">
            <CardContent className="py-3 text-center text-xs font-medium text-amber-800 dark:text-amber-200">
              A loja está fechada no momento. Você pode consultar o cardápio e montar sua sacola para enviar quando reabrirmos.
            </CardContent>
          </Card>
        )}

        {menu.combos.length > 0 && activeCategory === "all" && !search.trim() && (
          <section className="space-y-3">
            <h2 className="text-base font-bold tracking-tight">Combos especiais</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {menu.combos.map((combo) => (
                <Card key={combo.id} className="overflow-hidden rounded-xl border-primary/20">
                  <CardContent className="flex h-full flex-col justify-between p-4">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold">{combo.name}</h3>
                        <Badge className="shrink-0 bg-emerald-600 text-[10px] text-white">
                          Combo
                        </Badge>
                      </div>
                      {combo.description && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {combo.description}
                        </p>
                      )}
                      <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                        {combo.items.map((ci) => (
                          <li key={ci.productId}>
                            {ci.emoji} {ci.quantity}x {ci.name}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2 pt-2">
                      <span className="text-sm font-bold">
                        {formatBRL(combo.priceCents)}
                      </span>
                      <Button
                        size="sm"
                        disabled={addingToCart}
                        className="h-8 rounded-lg px-3 text-xs text-white"
                        style={{ backgroundColor: accent }}
                        onClick={() => void handleAddComboToCart(combo)}
                      >
                        Adicionar combo
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>
        )}

        {filteredProducts.length === 0 ? (
          <Card className="rounded-xl border-dashed">
            <CardContent className="py-12 text-center text-sm text-muted-foreground">
              {search.trim()
                ? `Nenhum produto encontrado para "${search}".`
                : "Nenhum produto disponível nesta categoria."}
            </CardContent>
          </Card>
        ) : (
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filteredProducts.map((product) => (
              <Card
                key={product.id}
                className={`overflow-hidden rounded-xl transition-shadow hover:shadow-md ${
                  !product.available ? "opacity-60" : "cursor-pointer"
                }`}
                onClick={() => product.available && openCustomization(product)}
              >
                <div className="flex sm:flex-col">
                  <div className="relative grid h-28 w-28 shrink-0 place-items-center bg-muted/70 sm:h-40 sm:w-full">
                    {product.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={product.imageUrl}
                        alt={product.name}
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    ) : (
                      <span className="text-4xl sm:text-5xl">{product.emoji}</span>
                    )}
                    {product.promoPriceCents !== null && (
                      <Badge className="absolute left-2 top-2 bg-emerald-600 text-[10px] text-white">
                        Promoção
                      </Badge>
                    )}
                  </div>
                  <CardContent className="flex flex-1 flex-col justify-between p-3.5">
                    <div>
                      <h3 className="text-sm font-semibold leading-snug">
                        {product.name}
                      </h3>
                      {product.description && (
                        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                          {product.description}
                        </p>
                      )}
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <div>
                        <span className="text-sm font-bold">
                          {formatBRL(product.effectivePriceCents)}
                        </span>
                        {product.promoPriceCents !== null && (
                          <span className="ml-1.5 text-xs text-muted-foreground line-through">
                            {formatBRL(product.priceCents)}
                          </span>
                        )}
                      </div>
                      <Button
                        size="sm"
                        disabled={!product.available}
                        className="h-8 rounded-lg px-3 text-xs"
                        style={
                          product.available ? { backgroundColor: accent } : undefined
                        }
                      >
                        {product.available ? "Adicionar" : "Indisponível"}
                      </Button>
                    </div>
                  </CardContent>
                </div>
              </Card>
            ))}
          </section>
        )}
      </main>

      {/* Fixed Mobile Bottom Cart Bar (PRD 11.10) */}
      {cartItemsCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 p-3 shadow-lg backdrop-blur">
          <div className="mx-auto max-w-6xl">
            <Button
              className="flex h-12 w-full items-center justify-between rounded-xl px-4 text-sm font-semibold text-white"
              style={{ backgroundColor: accent }}
              onClick={() => setCartOpen(true)}
            >
              <span className="flex items-center gap-2">
                <ShoppingBag className="size-4" />
                Ver sacola ({cartItemsCount}{" "}
                {cartItemsCount === 1 ? "item" : "itens"})
              </span>
              <span>{formatBRL(cart?.totalCents ?? 0)}</span>
            </Button>
          </div>
        </div>
      )}

      {/* Product Customization Modal (PRD 6.6) */}
      <Dialog
        open={Boolean(customProduct)}
        onOpenChange={(o) => !o && setCustomProduct(null)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          {customProduct && (
            <>
              <DialogHeader>
                <div className="mb-2 grid h-36 place-items-center overflow-hidden rounded-xl bg-muted">
                  {customProduct.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={customProduct.imageUrl}
                      alt={customProduct.name}
                      className="size-full object-cover"
                    />
                  ) : (
                    <span className="text-6xl">{customProduct.emoji}</span>
                  )}
                </div>
                <DialogTitle>{customProduct.name}</DialogTitle>
                {customProduct.description && (
                  <DialogDescription>{customProduct.description}</DialogDescription>
                )}
              </DialogHeader>

              <div className="space-y-4">
                {customProduct.variants.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase text-muted-foreground">
                      {customProduct.variants[0].groupName} (Obrigatório)
                    </p>
                    <div className="space-y-1.5">
                      {customProduct.variants.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setSelectedVariantId(v.id)}
                          className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left text-xs ${
                            selectedVariantId === v.id
                              ? "border-primary bg-primary/5 font-semibold"
                              : ""
                          }`}
                        >
                          <span>{v.name}</span>
                          <span>
                            {v.priceDeltaCents > 0
                              ? `+${formatBRL(v.priceDeltaCents)}`
                              : "Incluso"}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {customProduct.modifierGroups.map((g) => (
                  <div key={g.id} className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold uppercase text-muted-foreground">
                        {g.name}
                      </p>
                      <Badge variant={g.required ? "default" : "secondary"} className="text-[10px]">
                        {g.required ? "Obrigatório" : `Até ${g.maxSelection}`}
                      </Badge>
                    </div>
                    <div className="space-y-1.5">
                      {g.modifiers.map((m) => {
                        const checked = Boolean(selectedModifiers[m.id])
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => toggleModifier(g.id, m.id, g.maxSelection)}
                            className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left text-xs ${
                              checked
                                ? "border-primary bg-primary/5 font-semibold"
                                : ""
                            }`}
                          >
                            <span>{m.name}</span>
                            <span>
                              {m.priceDeltaCents > 0
                                ? `+${formatBRL(m.priceDeltaCents)}`
                                : "Grátis"}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}

                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Observações (opcional)
                  </label>
                  <Textarea
                    value={customObs}
                    onChange={(e) => setCustomObs(e.target.value)}
                    placeholder="Ex.: tirar cebola, maionese à parte..."
                  />
                </div>
              </div>

              <DialogFooter className="flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-2 rounded-lg border p-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    onClick={() => setCustomQty((q) => Math.max(1, q - 1))}
                  >
                    <Minus className="size-4" />
                  </Button>
                  <span className="w-6 text-center text-sm font-semibold">
                    {customQty}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    onClick={() => setCustomQty((q) => Math.min(20, q + 1))}
                  >
                    <Plus className="size-4" />
                  </Button>
                </div>
                <Button
                  className="flex-1 text-white"
                  style={{ backgroundColor: accent }}
                  disabled={addingToCart}
                  onClick={() => void handleAddToCart()}
                >
                  {addingToCart && (
                    <Loader2 className="mr-1.5 size-4 animate-spin" />
                  )}
                  Adicionar · {formatBRL(computedCustomUnitCents * customQty)}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Cart Drawer (PRD 6.9 & 6.10) */}
      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent className="flex w-full flex-col sm:max-w-md">
          <SheetHeader className="border-b pb-3">
            <SheetTitle>Sua sacola</SheetTitle>
            <SheetDescription>
              Revise os itens e finalize diretamente no WhatsApp de {menu.store.title}.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {!cart || cart.items.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                Sua sacola está vazia. Escolha seus itens no cardápio!
              </p>
            ) : (
              <>
                <div className="space-y-2.5">
                  {cart.items.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold">
                            {item.productName}
                            {item.variantName ? ` (${item.variantName})` : ""}
                          </p>
                          {item.modifiers.length > 0 && (
                            <p className="mt-0.5 text-muted-foreground">
                              + {item.modifiers.map((m) => m.name).join(", ")}
                            </p>
                          )}
                          {item.observations && (
                            <p className="mt-0.5 text-amber-700">
                              Obs.: {item.observations}
                            </p>
                          )}
                        </div>
                        <span className="font-semibold">
                          {formatBRL(item.totalCents)}
                        </span>
                      </div>
                      <div className="mt-2.5 flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="icon"
                            className="size-7"
                            onClick={() =>
                              void updateItemQty(item.id, item.quantity - 1)
                            }
                          >
                            {item.quantity === 1 ? (
                              <Trash2 className="size-3.5 text-destructive" />
                            ) : (
                              <Minus className="size-3.5" />
                            )}
                          </Button>
                          <span className="w-6 text-center font-semibold">
                            {item.quantity}
                          </span>
                          <Button
                            variant="outline"
                            size="icon"
                            className="size-7"
                            onClick={() =>
                              void updateItemQty(item.id, item.quantity + 1)
                            }
                          >
                            <Plus className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Delivery / Pickup & Payment Details */}
                <div className="space-y-3 border-t pt-3">
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={menu.store.deliveryEnabled === false}
                      variant={fulfillmentType === "DELIVERY" ? "default" : "outline"}
                      onClick={() => setFulfillmentType("DELIVERY")}
                    >
                      Entrega
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={menu.store.pickupEnabled === false}
                      variant={fulfillmentType === "PICKUP" ? "default" : "outline"}
                      onClick={() => setFulfillmentType("PICKUP")}
                    >
                      Retirada
                    </Button>
                  </div>

                  <Input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Seu nome"
                  />
                  <Input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Seu WhatsApp (com DDD)"
                  />

                  {fulfillmentType === "DELIVERY" && (
                    <div className="grid grid-cols-3 gap-2">
                      <Input
                        value={street}
                        onChange={(e) => setStreet(e.target.value)}
                        placeholder="Rua"
                        className="col-span-2"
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
                        className="col-span-3"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-medium">
                      Forma de pagamento preferida
                    </label>
                    <Select
                      value={paymentMethod}
                      onValueChange={(v) => setPaymentMethod(v ?? "PIX")}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue>
                          {PAYMENT_METHOD_LABELS[paymentMethod] || paymentMethod}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="PIX">Pix</SelectItem>
                        <SelectItem value="CREDIT_CARD">Cartão de crédito</SelectItem>
                        <SelectItem value="DEBIT_CARD">Cartão de débito</SelectItem>
                        <SelectItem value="CASH">Dinheiro</SelectItem>
                        <SelectItem value="ON_DELIVERY">Pagamento na entrega</SelectItem>
                        <SelectItem value="ON_PICKUP">Pagamento na retirada</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </>
            )}
          </div>

          {cart && cart.items.length > 0 && (
            <div className="space-y-3 border-t p-4">
              <div className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span>{formatBRL(cart.subtotalCents)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Taxa de entrega</span>
                  <span>
                    {fulfillmentType === "DELIVERY"
                      ? formatBRL(menu.store.deliveryFeeCents ?? 0)
                      : "Grátis"}
                  </span>
                </div>
                <div className="flex justify-between pt-1 text-sm font-bold">
                  <span>Total</span>
                  <span>
                    {formatBRL(
                      cart.subtotalCents +
                        (fulfillmentType === "DELIVERY"
                          ? menu.store.deliveryFeeCents ?? 0
                          : 0)
                    )}
                  </span>
                </div>
              </div>
              {(menu.store.minOrderCents ?? 0) > 0 &&
                cart.subtotalCents < (menu.store.minOrderCents ?? 0) && (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-center text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    Pedido mínimo: {formatBRL(menu.store.minOrderCents ?? 0)} — faltam{" "}
                    {formatBRL((menu.store.minOrderCents ?? 0) - cart.subtotalCents)}
                  </p>
                )}
              <Button
                className="h-11 w-full gap-2 rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700"
                disabled={
                  submittingHandoff ||
                  ((menu.store.minOrderCents ?? 0) > 0 &&
                    cart.subtotalCents < (menu.store.minOrderCents ?? 0))
                }
                onClick={() => void handleCheckoutWhatsApp()}
              >
                {submittingHandoff ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <MessageCircle className="size-4" />
                )}
                Finalizar pelo WhatsApp
              </Button>
              <p className="text-center text-[11px] text-muted-foreground">
                Você revisará e confirmará seu pedido diretamente na conversa.
              </p>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
