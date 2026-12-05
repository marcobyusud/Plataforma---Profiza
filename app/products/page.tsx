"use client"

import * as React from "react"
import {
  Boxes,
  ChefHat,
  FolderPlus,
  Layers,
  Loader2,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react"
import { toast } from "sonner"
import { AppSidebar } from "@/components/layout/app-sidebar"
import {
  ProfizaProductCard,
  type ProfizaProductItem,
} from "@/components/profiza/product-card"
import { ProfizaConfirmationDialog } from "@/components/profiza/confirmation-dialog"
import { ProfizaEmptyState } from "@/components/profiza/empty-state"
import { ProfizaErrorState } from "@/components/profiza/error-state"
import { ProfizaLoadingState } from "@/components/profiza/loading-state"
import { RequirePermission } from "@/components/profiza/require-permission"
import { useDebounce } from "@/hooks/use-debounce"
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
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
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
import { compressImageBeforeUpload } from "@/lib/utils/client-compress"
import {
  estimateBase64Bytes,
  formatFileBytes,
  isBase64DataUri,
} from "@/lib/utils/media-validation"
import { formatBRL, formatDateTimeBR, parseBRLToCents } from "@/lib/utils/format"

interface CategoryItem {
  id: string
  name: string
  description: string | null
  displayOrder: number
  active: boolean
  _count?: { products: number }
}

interface ModifierGroupItem {
  id: string
  name: string
  description: string | null
  minSelection: number
  maxSelection: number
  required: boolean
  productsCount: number
  modifiers: Array<{ id: string; name: string; priceDeltaCents: number }>
}

interface ComboItem {
  id: string
  name: string
  description: string | null
  priceCents: number
  active: boolean
  available: boolean
  items: Array<{ productId: string; productName: string; emoji: string; quantity: number }>
}

interface StockMoveItem {
  id: string
  type: string
  quantityDelta: number
  previousQty: number
  newQty: number
  reason: string | null
  createdAt: string
  product: { name: string; sku: string | null }
  actor: { name: string } | null
}

interface IngredientItem {
  id: string
  name: string
  sku: string | null
  unit: string
  unitLabel: string
  stockQty: number
  minStockQty: number
  costPerUnit: number
  stockStatus: "ACTIVE" | "LOW_STOCK" | "OUT_OF_STOCK"
  productsCount: number
  linkedProducts: Array<{ productId: string; productName: string; quantity: number }>
}

interface IngredientMoveItem {
  id: string
  type: string
  quantityDelta: number
  previousQty: number
  newQty: number
  reason: string | null
  orderCode: string | null
  createdAt: string
  ingredient: { id: string; name: string; unit: string; unitLabel: string }
  actor: { name: string } | null
}

const STOCK_MOVE_LABELS: Record<string, string> = {
  IN: "Entrada",
  OUT: "Saída",
  ADJUSTMENT: "Ajuste",
  ORDER_RESERVE: "Reserva de pedido",
  ORDER_DEDUCTION: "Baixa de pedido",
  ORDER_CANCEL_RETURN: "Estorno de pedido",
  ORDER_RETURN: "Estorno de pedido",
  KITCHEN_USAGE: "Uso na cozinha",
  KITCHEN_RETURN: "Estorno da cozinha",
}

const INGREDIENT_UNITS: Array<{ value: string; label: string }> = [
  { value: "UN", label: "Unidade (un)" },
  { value: "G", label: "Gramas (g)" },
  { value: "KG", label: "Quilogramas (kg)" },
  { value: "ML", label: "Mililitros (ml)" },
  { value: "L", label: "Litros (L)" },
  { value: "SLICE", label: "Fatias (fatia)" },
  { value: "PORTION", label: "Porções (porção)" },
]

export default function ProductsPage() {
  const { user, hasPermission } = useAuth()
  const [products, setProducts] = React.useState<ProfizaProductItem[]>([])
  const [categories, setCategories] = React.useState<CategoryItem[]>([])
  const [modifierGroups, setModifierGroups] = React.useState<ModifierGroupItem[]>([])
  const [combos, setCombos] = React.useState<ComboItem[]>([])
  const [stockMoves, setStockMoves] = React.useState<StockMoveItem[]>([])
  const [ingredients, setIngredients] = React.useState<IngredientItem[]>([])
  const [ingredientMoves, setIngredientMoves] = React.useState<IngredientMoveItem[]>([])
  const [movesView, setMovesView] = React.useState<"ingredients" | "products">("ingredients")
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const [search, setSearch] = React.useState("")
  const debouncedSearch = useDebounce(search, 300)
  const [categoryFilter, setCategoryFilter] = React.useState("all")
  const [lowStockOnly, setLowStockOnly] = React.useState(false)

  // Product modal
  const [prodDialogOpen, setProdDialogOpen] = React.useState(false)
  const [editingProduct, setEditingProduct] =
    React.useState<ProfizaProductItem | null>(null)
  const [pName, setPName] = React.useState("")
  const [pDesc, setPDesc] = React.useState("")
  const [pCategory, setPCategory] = React.useState("")
  const [pPrice, setPPrice] = React.useState("")
  const [pPromo, setPPromo] = React.useState("")
  const [pSku, setPSku] = React.useState("")
  const [pEmoji, setPEmoji] = React.useState("🍽️")
  const [pImageUrl, setPImageUrl] = React.useState("")
  const [pStock, setPStock] = React.useState("20")
  const [pMinStock, setPMinStock] = React.useState("5")
  const [pFeatured, setPFeatured] = React.useState(false)
  const [pTrackStock, setPTrackStock] = React.useState(true)
  const [pModGroups, setPModGroups] = React.useState<string[]>([])
  const [pRecipe, setPRecipe] = React.useState<
    Array<{ ingredientId: string; quantity: string }>
  >([])
  const [uploadingImg, setUploadingImg] = React.useState(false)
  const [saving, setSaving] = React.useState(false)

  // Ingredient CRUD modal
  const [ingDialogOpen, setIngDialogOpen] = React.useState(false)
  const [editingIngredient, setEditingIngredient] = React.useState<IngredientItem | null>(null)
  const [ingName, setIngName] = React.useState("")
  const [ingSku, setIngSku] = React.useState("")
  const [ingUnit, setIngUnit] = React.useState("UN")
  const [ingStockQty, setIngStockQty] = React.useState("50")
  const [ingMinStock, setIngMinStock] = React.useState("10")

  // Ingredient stock movement modal
  const [ingStockTarget, setIngStockTarget] = React.useState<IngredientItem | null>(null)
  const [ingMoveType, setIngMoveType] = React.useState<"IN" | "OUT" | "ADJUSTMENT">("IN")
  const [ingMoveQty, setIngMoveQty] = React.useState("10")
  const [ingMoveReason, setIngMoveReason] = React.useState("")

  // Stock modal
  const [stockTarget, setStockTarget] = React.useState<ProfizaProductItem | null>(null)
  const [stockType, setStockType] = React.useState("IN")
  const [stockQty, setStockQty] = React.useState("10")
  const [stockReason, setStockReason] = React.useState("")

  // Category modal (create & edit)
  const [catDialogOpen, setCatDialogOpen] = React.useState(false)
  const [editingCategory, setEditingCategory] = React.useState<CategoryItem | null>(null)
  const [catName, setCatName] = React.useState("")
  const [catDesc, setCatDesc] = React.useState("")

  // Combo modal
  const [comboDialogOpen, setComboDialogOpen] = React.useState(false)
  const [comboName, setComboName] = React.useState("")
  const [comboDesc, setComboDesc] = React.useState("")
  const [comboPrice, setComboPrice] = React.useState("")
  const [comboProductIds, setComboProductIds] = React.useState<Record<string, number>>({})

  // Modifier group modal
  const [modDialogOpen, setModDialogOpen] = React.useState(false)
  const [modName, setModName] = React.useState("")
  const [modRequired, setModRequired] = React.useState(false)
  const [modMax, setModMax] = React.useState("3")
  const [modItemsText, setModItemsText] = React.useState(
    "Bacon extra;6,50\nQueijo extra;4,50"
  )

  const loadAll = React.useCallback(async () => {
    try {
      const sp = new URLSearchParams({ pageSize: "100" })
      if (debouncedSearch.trim()) sp.set("search", debouncedSearch.trim())
      if (categoryFilter !== "all") sp.set("categoryId", categoryFilter)
      if (lowStockOnly) sp.set("lowStock", "true")

      const [pRes, cRes, mRes, cbRes, sRes, ingRes, ingMvRes] = await Promise.all([
        apiFetch<{ items: ProfizaProductItem[] }>(`/api/products?${sp.toString()}`),
        apiFetch<{ items: CategoryItem[] }>("/api/categories"),
        apiFetch<{ items: ModifierGroupItem[] }>("/api/modifiers"),
        apiFetch<{ items: ComboItem[] }>("/api/combos"),
        apiFetch<{ items: StockMoveItem[] }>("/api/products/all/stock"),
        apiFetch<{ items: IngredientItem[] }>("/api/ingredients"),
        apiFetch<{ items: IngredientMoveItem[] }>("/api/ingredients/all/stock"),
      ])
      setError(null)
      setProducts(pRes.items)
      setCategories(cRes.items)
      setModifierGroups(mRes.items)
      setCombos(cbRes.items)
      setStockMoves(sRes.items)
      setIngredients(ingRes.items)
      setIngredientMoves(ingMvRes.items)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar catálogo.")
    } finally {
      setLoading(false)
    }
  }, [categoryFilter, debouncedSearch, lowStockOnly])

  React.useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadAll()
    })
    return () => {
      cancelled = true
    }
  }, [loadAll])

  // Real-time sync: immediately reflects stock deductions from orders & kitchen preparation
  useRealtimeEvents((ev) => {
    if (
      ev.type === "stock.updated" ||
      ev.type === "stock.low" ||
      ev.type === "catalog.updated" ||
      ev.type === "order.created" ||
      ev.type === "order.status_changed" ||
      ev.type === "kitchen.updated"
    ) {
      void loadAll()
    }
  }, Boolean(user))

  const openNewProduct = () => {
    setEditingProduct(null)
    setPName("")
    setPDesc("")
    setPCategory(categories[0]?.id || "")
    setPPrice("")
    setPPromo("")
    setPSku("")
    setPEmoji("🍽️")
    setPImageUrl("")
    setPStock("20")
    setPMinStock("5")
    setPFeatured(false)
    setPTrackStock(true)
    setPModGroups([])
    setPRecipe([])
    setProdDialogOpen(true)
  }

  const openEditProduct = (p: ProfizaProductItem) => {
    setEditingProduct(p)
    setPName(p.name)
    setPDesc(p.description || "")
    setPCategory(p.categoryId || "")
    setPPrice((p.priceCents / 100).toFixed(2).replace(".", ","))
    setPPromo(
      p.promoPriceCents !== null
        ? (p.promoPriceCents / 100).toFixed(2).replace(".", ",")
        : ""
    )
    setPSku(p.sku || "")
    setPEmoji(p.emoji || "🍽️")
    setPImageUrl(p.imageUrl || "")
    setPStock(String(p.stockQty))
    setPMinStock(String(p.minStockQty))
    setPFeatured(p.featured)
    setPTrackStock(p.trackStock)
    setPModGroups(p.modifierGroups.map((m) => m.id))
    setPRecipe(
      (p.recipe ?? []).map((r) => ({
        ingredientId: r.ingredientId,
        quantity: String(r.quantity),
      }))
    )
    setProdDialogOpen(true)
  }

  const openNewIngredient = () => {
    setEditingIngredient(null)
    setIngName("")
    setIngSku("")
    setIngUnit("UN")
    setIngStockQty("50")
    setIngMinStock("10")
    setIngDialogOpen(true)
  }

  const openEditIngredient = (ing: IngredientItem) => {
    setEditingIngredient(ing)
    setIngName(ing.name)
    setIngSku(ing.sku || "")
    setIngUnit(ing.unit)
    setIngStockQty(String(ing.stockQty))
    setIngMinStock(String(ing.minStockQty))
    setIngDialogOpen(true)
  }

  const handleSaveIngredient = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const payload = {
        name: ingName,
        sku: ingSku || null,
        unit: ingUnit,
        ...(editingIngredient ? {} : { stockQty: Number(ingStockQty.replace(",", ".") || 0) }),
        minStockQty: Number(ingMinStock.replace(",", ".") || 5),
      }
      if (editingIngredient) {
        await apiFetch(`/api/ingredients/${editingIngredient.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        })
        toast.success("Insumo atualizado!")
      } else {
        await apiFetch("/api/ingredients", {
          method: "POST",
          body: JSON.stringify(payload),
        })
        toast.success("Insumo cadastrado no estoque!")
      }
      setIngDialogOpen(false)
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar insumo.")
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteIngredient = async (ing: IngredientItem) => {
    await apiFetch(`/api/ingredients/${ing.id}`, { method: "DELETE" })
    toast.success(`Insumo "${ing.name}" removido.`)
    await loadAll()
  }

  const handleIngredientStockSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ingStockTarget) return
    setSaving(true)
    try {
      await apiFetch(`/api/ingredients/${ingStockTarget.id}/stock`, {
        method: "POST",
        body: JSON.stringify({
          type: ingMoveType,
          quantity: Number(ingMoveQty.replace(",", ".")),
          reason: ingMoveReason || "Ajuste manual de estoque de insumo",
        }),
      })
      toast.success(`Estoque de "${ingStockTarget.name}" atualizado!`)
      setIngStockTarget(null)
      setIngMoveReason("")
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao movimentar insumo.")
    } finally {
      setSaving(false)
    }
  }

  const handleImageUpload = async (file: File | undefined) => {
    if (!file) return
    setUploadingImg(true)
    try {
      const originalBytes = file.size
      const prepared = await compressImageBeforeUpload(file, {
        maxWidth: 1000,
        maxHeight: 1000,
        quality: 0.8,
      })
      const form = new FormData()
      form.append("file", prepared)
      form.append("purpose", "product")
      const res = await apiFetch<{
        url: string
        compressedSize?: number
        provider?: string
      }>("/api/uploads", {
        method: "POST",
        body: form,
      })
      setPImageUrl(res.url)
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
      toast.error(err instanceof Error ? err.message : "Falha no upload da imagem.")
    } finally {
      setUploadingImg(false)
    }
  }

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const payload = {
        name: pName,
        description: pDesc || null,
        categoryId: pCategory || null,
        sku: pSku || null,
        emoji: pEmoji || "🍽️",
        imageUrl: pImageUrl || null,
        priceCents: parseBRLToCents(pPrice),
        promoPriceCents: pPromo.trim() ? parseBRLToCents(pPromo) : null,
        trackStock: pTrackStock,
        ...(editingProduct ? {} : { stockQty: Number(pStock || 0) }),
        minStockQty: Number(pMinStock || 5),
        featured: pFeatured,
        modifierGroupIds: pModGroups,
        recipe: pRecipe
          .filter((r) => r.ingredientId && Number(r.quantity.replace(",", ".")) > 0)
          .map((r) => ({
            ingredientId: r.ingredientId,
            quantity: Number(r.quantity.replace(",", ".")),
          })),
      }

      if (editingProduct) {
        await apiFetch(`/api/products/${editingProduct.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        })
        toast.success("Produto atualizado!")
      } else {
        await apiFetch("/api/products", {
          method: "POST",
          body: JSON.stringify(payload),
        })
        toast.success("Produto cadastrado com sucesso!")
      }
      setProdDialogOpen(false)
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar produto.")
    } finally {
      setSaving(false)
    }
  }

  const handleStockSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!stockTarget) return
    setSaving(true)
    try {
      await apiFetch(`/api/products/${stockTarget.id}/stock`, {
        method: "POST",
        body: JSON.stringify({
          type: stockType,
          quantity: Number(stockQty),
          reason: stockReason || "Ajuste operacional de estoque",
        }),
      })
      toast.success("Estoque atualizado!")
      setStockTarget(null)
      setStockReason("")
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao movimentar estoque.")
    } finally {
      setSaving(false)
    }
  }

  const openNewCategory = () => {
    setEditingCategory(null)
    setCatName("")
    setCatDesc("")
    setCatDialogOpen(true)
  }

  const openEditCategory = (cat: CategoryItem) => {
    setEditingCategory(cat)
    setCatName(cat.name)
    setCatDesc(cat.description || "")
    setCatDialogOpen(true)
  }

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      if (editingCategory) {
        await apiFetch(`/api/categories/${editingCategory.id}`, {
          method: "PATCH",
          body: JSON.stringify({ name: catName, description: catDesc || null }),
        })
        toast.success("Categoria atualizada!")
      } else {
        await apiFetch("/api/categories", {
          method: "POST",
          body: JSON.stringify({ name: catName, description: catDesc || null }),
        })
        toast.success("Categoria criada!")
      }
      setCatDialogOpen(false)
      setEditingCategory(null)
      setCatName("")
      setCatDesc("")
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar categoria.")
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteCategory = async (cat: CategoryItem) => {
    await apiFetch(`/api/categories/${cat.id}`, { method: "DELETE" })
    toast.success(`Categoria "${cat.name}" removida.`)
    await loadAll()
  }

  const handleCreateCombo = async (e: React.FormEvent) => {
    e.preventDefault()
    const items = Object.entries(comboProductIds)
      .filter(([, qty]) => qty > 0)
      .map(([productId, quantity]) => ({ productId, quantity }))
    if (items.length === 0) {
      toast.error("Selecione ao menos um produto para o combo.")
      return
    }
    setSaving(true)
    try {
      await apiFetch("/api/combos", {
        method: "POST",
        body: JSON.stringify({
          name: comboName,
          description: comboDesc || null,
          priceCents: parseBRLToCents(comboPrice),
          items,
        }),
      })
      toast.success("Combo criado com sucesso!")
      setComboDialogOpen(false)
      setComboName("")
      setComboDesc("")
      setComboPrice("")
      setComboProductIds({})
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao criar combo.")
    } finally {
      setSaving(false)
    }
  }

  const handleCreateModifierGroup = async (e: React.FormEvent) => {
    e.preventDefault()
    const modifiers = modItemsText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [n, priceStr] = line.split(";")
        return { name: (n || "").trim(), priceDeltaCents: parseBRLToCents(priceStr || "0") }
      })
      .filter((m) => m.name)

    if (modifiers.length === 0) {
      toast.error("Informe ao menos um adicional no formato Nome;Preço")
      return
    }
    setSaving(true)
    try {
      await apiFetch("/api/modifiers", {
        method: "POST",
        body: JSON.stringify({
          name: modName,
          required: modRequired,
          minSelection: modRequired ? 1 : 0,
          maxSelection: Math.max(1, Number(modMax || 3)),
          modifiers,
        }),
      })
      toast.success("Grupo de adicionais criado!")
      setModDialogOpen(false)
      setModName("")
      await loadAll()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao criar grupo.")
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
              <p className="text-sm font-semibold">Produtos & Cardápio</p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                Catálogo completo, adicionais, combos e controle transacional de estoque
              </p>
            </div>
          </div>
          {hasPermission("products:write") && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={openNewCategory}
              >
                <FolderPlus className="size-4" />
                <span className="hidden sm:inline">Categoria</span>
              </Button>
              <Button size="sm" onClick={openNewProduct}>
                <PackagePlus className="size-4" />
                <span className="hidden sm:inline">Adicionar produto</span>
              </Button>
            </div>
          )}
        </header>

        <RequirePermission permission="products:read">
        <main className="mx-auto w-full max-w-[1440px] p-4 sm:p-6">
          {error ? (
            <ProfizaErrorState description={error} onRetry={() => void loadAll()} />
          ) : (
            <Tabs defaultValue="products">
              <TabsList className="mb-4 flex-wrap">
                <TabsTrigger value="products" className="gap-1.5">
                  <Package className="size-3.5" />
                  Produtos ({products.length})
                </TabsTrigger>
                <TabsTrigger value="ingredients" className="gap-1.5">
                  <ChefHat className="size-3.5" />
                  Insumos / Cozinha ({ingredients.length})
                </TabsTrigger>
                <TabsTrigger value="categories" className="gap-1.5">
                  <Layers className="size-3.5" />
                  Categorias ({categories.length})
                </TabsTrigger>
                <TabsTrigger value="modifiers" className="gap-1.5">
                  <Sparkles className="size-3.5" />
                  Adicionais ({modifierGroups.length})
                </TabsTrigger>
                <TabsTrigger value="combos">Combos ({combos.length})</TabsTrigger>
                <TabsTrigger value="stock" className="gap-1.5">
                  <Boxes className="size-3.5" />
                  Movimentações
                </TabsTrigger>
              </TabsList>

              <TabsContent value="products">
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 sm:max-w-sm">
                    <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="pl-8"
                      placeholder="Buscar produtos ou SKU"
                    />
                  </div>
                  <Select
                    value={categoryFilter}
                    onValueChange={(v) => setCategoryFilter(v ?? "all")}
                  >
                    <SelectTrigger className="h-9 w-44">
                      <SelectValue>
                        {categoryFilter === "all"
                          ? "Todas categorias"
                          : categories.find((c) => c.id === categoryFilter)?.name ||
                            "Categoria"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Todas categorias</SelectItem>
                      {categories.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant={lowStockOnly ? "default" : "outline"}
                    size="sm"
                    onClick={() => setLowStockOnly((v) => !v)}
                  >
                    Estoque baixo
                  </Button>
                </div>

                {loading ? (
                  <ProfizaLoadingState rows={4} />
                ) : products.length === 0 ? (
                  <ProfizaEmptyState
                    icon={Package}
                    title="Nenhum produto encontrado"
                    description="Cadastre produtos para disponibilizá-los nos pedidos e no E-Cardápio."
                    actionLabel={
                      hasPermission("products:write")
                        ? "Adicionar produto"
                        : undefined
                    }
                    onAction={
                      hasPermission("products:write") ? openNewProduct : undefined
                    }
                  />
                ) : (
                  <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {products.map((product) => (
                      <ProfizaProductCard
                        key={product.id}
                        product={product}
                        canWrite={hasPermission("products:write")}
                        canManageStock={hasPermission("stock:manage")}
                        canDelete={hasPermission("products:delete")}
                        onEdit={openEditProduct}
                        onStock={(p) => {
                          setStockTarget(p)
                          setStockType("IN")
                          setStockQty("10")
                        }}
                        onToggleAvailable={async (p, next) => {
                          try {
                            await apiFetch(`/api/products/${p.id}`, {
                              method: "PATCH",
                              body: JSON.stringify({ available: next }),
                            })
                            toast.success(
                              next
                                ? `"${p.name}" disponibilizado.`
                                : `"${p.name}" pausado.`
                            )
                            await loadAll()
                          } catch (err) {
                            toast.error(
                              err instanceof Error ? err.message : "Erro ao atualizar."
                            )
                          }
                        }}
                        onDelete={async (p) => {
                          await apiFetch(`/api/products/${p.id}`, {
                            method: "DELETE",
                          })
                          toast.success(`"${p.name}" removido do catálogo.`)
                          await loadAll()
                        }}
                      />
                    ))}
                  </section>
                )}
              </TabsContent>

              <TabsContent value="ingredients" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    Os insumos vinculados na ficha técnica dos produtos são descontados automaticamente assim que a cozinha inicia o preparo.
                  </p>
                  {hasPermission("products:write") && (
                    <Button size="sm" onClick={openNewIngredient}>
                      <Plus className="mr-1.5 size-4" />
                      Novo insumo
                    </Button>
                  )}
                </div>

                {ingredients.length === 0 ? (
                  <ProfizaEmptyState
                    icon={ChefHat}
                    title="Nenhum insumo cadastrado"
                    description="Cadastre ingredientes (pão, bacon, carne, queijo, massa) e vincule na ficha técnica dos produtos."
                    actionLabel={
                      hasPermission("products:write") ? "Cadastrar insumo" : undefined
                    }
                    onAction={
                      hasPermission("products:write") ? openNewIngredient : undefined
                    }
                  />
                ) : (
                  <Card className="overflow-hidden rounded-[8px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-6">Insumo</TableHead>
                          <TableHead>Saldo atual</TableHead>
                          <TableHead className="hidden sm:table-cell">Mínimo</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="hidden md:table-cell">
                            Usado em
                          </TableHead>
                          <TableHead className="pr-4 text-right">Ações</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {ingredients.map((ing) => (
                          <TableRow key={ing.id}>
                            <TableCell className="pl-6">
                              <p className="font-medium">{ing.name}</p>
                              {ing.sku && (
                                <p className="text-[11px] text-muted-foreground">
                                  {ing.sku}
                                </p>
                              )}
                            </TableCell>
                            <TableCell className="font-semibold">
                              {ing.stockQty} {ing.unitLabel}
                            </TableCell>
                            <TableCell className="hidden text-xs text-muted-foreground sm:table-cell">
                              {ing.minStockQty} {ing.unitLabel}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant="outline"
                                className={
                                  ing.stockStatus === "OUT_OF_STOCK"
                                    ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300"
                                    : ing.stockStatus === "LOW_STOCK"
                                      ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300"
                                      : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300"
                                }
                              >
                                {ing.stockStatus === "OUT_OF_STOCK"
                                  ? "Zerado"
                                  : ing.stockStatus === "LOW_STOCK"
                                    ? "Estoque baixo"
                                    : "Normal"}
                              </Badge>
                            </TableCell>
                            <TableCell className="hidden max-w-[260px] truncate text-xs text-muted-foreground md:table-cell">
                              {ing.linkedProducts.length > 0
                                ? ing.linkedProducts
                                    .map((lp) => `${lp.productName} (${lp.quantity}${ing.unitLabel})`)
                                    .join(", ")
                                : "Não vinculado"}
                            </TableCell>
                            <TableCell className="pr-4 text-right">
                              <div className="inline-flex items-center gap-1">
                                {hasPermission("stock:manage") && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-7 gap-1 px-2 text-xs"
                                    onClick={() => {
                                      setIngStockTarget(ing)
                                      setIngMoveType("IN")
                                      setIngMoveQty("10")
                                    }}
                                  >
                                    <Boxes className="size-3.5" />
                                    Estoque
                                  </Button>
                                )}
                                {hasPermission("products:write") && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-7"
                                    aria-label="Editar insumo"
                                    onClick={() => openEditIngredient(ing)}
                                  >
                                    <Pencil className="size-3.5" />
                                  </Button>
                                )}
                                {hasPermission("products:delete") && (
                                  <ProfizaConfirmationDialog
                                    trigger={
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="size-7 text-destructive hover:text-destructive"
                                        aria-label="Remover insumo"
                                      >
                                        <Trash2 className="size-3.5" />
                                      </Button>
                                    }
                                    title="Remover insumo"
                                    description={`Remover "${ing.name}" do estoque de insumos e das fichas técnicas?`}
                                    confirmLabel="Remover"
                                    destructive
                                    onConfirm={() => handleDeleteIngredient(ing)}
                                  />
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Card>
                )}
              </TabsContent>

              <TabsContent value="categories" className="space-y-4">
                {hasPermission("products:write") && (
                  <Button size="sm" onClick={openNewCategory}>
                    <FolderPlus className="mr-1.5 size-4" />
                    Nova categoria
                  </Button>
                )}
                {categories.length === 0 ? (
                  <ProfizaEmptyState
                    icon={Layers}
                    title="Nenhuma categoria cadastrada"
                    description="Organize seus produtos em categorias para facilitar a navegação no cardápio."
                  />
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {categories.map((cat) => (
                      <Card key={cat.id} className="rounded-[8px]">
                        <CardHeader className="flex-row items-center justify-between gap-2 pb-2">
                          <CardTitle className="truncate text-sm">{cat.name}</CardTitle>
                          <div className="flex items-center gap-1">
                            <Badge variant="secondary">
                              {cat._count?.products ?? 0} itens
                            </Badge>
                            {hasPermission("products:write") && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-7"
                                aria-label="Editar categoria"
                                onClick={() => openEditCategory(cat)}
                              >
                                <Pencil className="size-3.5" />
                              </Button>
                            )}
                            {hasPermission("products:delete") && (
                              <ProfizaConfirmationDialog
                                trigger={
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-7 text-destructive hover:text-destructive"
                                    aria-label="Remover categoria"
                                  >
                                    <Trash2 className="size-3.5" />
                                  </Button>
                                }
                                title="Remover categoria"
                                description={`Deseja remover a categoria "${cat.name}"? Os produtos vinculados permanecerão no catálogo sem categoria.`}
                                confirmLabel="Remover"
                                destructive
                                onConfirm={() => handleDeleteCategory(cat)}
                              />
                            )}
                          </div>
                        </CardHeader>
                        <CardContent className="text-xs text-muted-foreground">
                          {cat.description || "Sem descrição cadastrada."}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="modifiers" className="space-y-4">
                {hasPermission("products:write") && (
                  <Button size="sm" onClick={() => setModDialogOpen(true)}>
                    <Plus className="mr-1.5 size-4" />
                    Novo grupo de adicionais
                  </Button>
                )}
                <div className="grid gap-3 md:grid-cols-2">
                  {modifierGroups.map((g) => (
                    <Card key={g.id} className="rounded-[8px]">
                      <CardHeader className="pb-2">
                        <div className="flex items-center justify-between">
                          <CardTitle className="text-sm">{g.name}</CardTitle>
                          <Badge variant={g.required ? "default" : "secondary"}>
                            {g.required ? "Obrigatório" : "Opcional"} · {g.minSelection}–
                            {g.maxSelection}
                          </Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-1.5 text-xs">
                        {g.modifiers.map((m) => (
                          <div
                            key={m.id}
                            className="flex justify-between rounded bg-muted/50 px-2.5 py-1.5"
                          >
                            <span>{m.name}</span>
                            <span className="font-semibold">
                              +{formatBRL(m.priceDeltaCents)}
                            </span>
                          </div>
                        ))}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </TabsContent>

              <TabsContent value="combos" className="space-y-4">
                {hasPermission("products:write") && (
                  <Button size="sm" onClick={() => setComboDialogOpen(true)}>
                    <Plus className="mr-1.5 size-4" />
                    Novo combo
                  </Button>
                )}
                {combos.length === 0 ? (
                  <ProfizaEmptyState
                    icon={Package}
                    title="Nenhum combo cadastrado"
                    description="Crie combos promocionais combinando produtos do catálogo."
                    actionLabel={
                      hasPermission("products:write") ? "Criar combo" : undefined
                    }
                    onAction={
                      hasPermission("products:write")
                        ? () => setComboDialogOpen(true)
                        : undefined
                    }
                  />
                ) : (
                  <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                    {combos.map((cb) => (
                      <Card key={cb.id} className="rounded-[8px]">
                        <CardHeader className="pb-2">
                          <div className="flex items-center justify-between">
                            <CardTitle className="text-sm">{cb.name}</CardTitle>
                            <span className="font-semibold text-primary">
                              {formatBRL(cb.priceCents)}
                            </span>
                          </div>
                          {cb.description && (
                            <p className="text-xs text-muted-foreground">
                              {cb.description}
                            </p>
                          )}
                        </CardHeader>
                        <CardContent className="space-y-1 text-xs">
                          {cb.items.map((i) => (
                            <p key={i.productId}>
                              {i.emoji} {i.quantity}x {i.productName}
                            </p>
                          ))}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="stock" className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant={movesView === "ingredients" ? "default" : "outline"}
                    onClick={() => setMovesView("ingredients")}
                  >
                    Insumos da cozinha ({ingredientMoves.length})
                  </Button>
                  <Button
                    size="sm"
                    variant={movesView === "products" ? "default" : "outline"}
                    onClick={() => setMovesView("products")}
                  >
                    Produtos acabados ({stockMoves.length})
                  </Button>
                </div>

                {movesView === "ingredients" ? (
                  ingredientMoves.length === 0 ? (
                    <ProfizaEmptyState
                      icon={ChefHat}
                      title="Nenhuma movimentação de insumos"
                      description="Assim que a cozinha iniciar o preparo de um pedido ou houver reposição de ingredientes, os registros aparecerão aqui em tempo real."
                    />
                  ) : (
                    <Card className="overflow-hidden rounded-[8px]">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="pl-6">Data</TableHead>
                            <TableHead>Insumo</TableHead>
                            <TableHead>Tipo</TableHead>
                            <TableHead>Variação</TableHead>
                            <TableHead>Saldo</TableHead>
                            <TableHead className="pr-6">Motivo / Pedido</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {ingredientMoves.map((m) => (
                            <TableRow key={m.id}>
                              <TableCell className="pl-6 text-xs text-muted-foreground">
                                {formatDateTimeBR(m.createdAt)}
                              </TableCell>
                              <TableCell className="font-medium">
                                {m.ingredient.name}
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline">
                                  {STOCK_MOVE_LABELS[m.type] || m.type}
                                </Badge>
                              </TableCell>
                              <TableCell
                                className={
                                  m.quantityDelta >= 0
                                    ? "font-semibold text-emerald-600"
                                    : "font-semibold text-red-600"
                                }
                              >
                                {m.quantityDelta >= 0
                                  ? `+${m.quantityDelta}`
                                  : m.quantityDelta}{" "}
                                {m.ingredient.unitLabel}
                              </TableCell>
                              <TableCell className="text-xs">
                                {m.previousQty} →{" "}
                                <strong>
                                  {m.newQty} {m.ingredient.unitLabel}
                                </strong>
                              </TableCell>
                              <TableCell className="pr-6 text-xs text-muted-foreground">
                                {m.reason || "—"}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </Card>
                  )
                ) : stockMoves.length === 0 ? (
                  <ProfizaEmptyState
                    icon={Boxes}
                    title="Nenhuma movimentação registrada"
                    description="As entradas, saídas e baixas automáticas de estoque aparecerão aqui."
                  />
                ) : (
                <Card className="overflow-hidden rounded-[8px]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-6">Data</TableHead>
                        <TableHead>Produto</TableHead>
                        <TableHead>Tipo</TableHead>
                        <TableHead>Variação</TableHead>
                        <TableHead>Saldo</TableHead>
                        <TableHead className="pr-6">Motivo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {stockMoves.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell className="pl-6 text-xs text-muted-foreground">
                            {formatDateTimeBR(m.createdAt)}
                          </TableCell>
                          <TableCell className="font-medium">{m.product.name}</TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {STOCK_MOVE_LABELS[m.type] || m.type}
                            </Badge>
                          </TableCell>
                          <TableCell
                            className={
                              m.quantityDelta >= 0
                                ? "font-semibold text-emerald-600"
                                : "font-semibold text-red-600"
                            }
                          >
                            {m.quantityDelta >= 0
                              ? `+${m.quantityDelta}`
                              : m.quantityDelta}
                          </TableCell>
                          <TableCell className="text-xs">
                            {m.previousQty} → <strong>{m.newQty}</strong>
                          </TableCell>
                          <TableCell className="pr-6 text-xs text-muted-foreground">
                            {m.reason || "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Card>
                )}
              </TabsContent>
            </Tabs>
          )}
        </main>
        </RequirePermission>

        {/* Product Create/Edit Dialog */}
        <Dialog open={prodDialogOpen} onOpenChange={setProdDialogOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {editingProduct ? "Editar produto" : "Novo produto"}
              </DialogTitle>
              <DialogDescription>
                Os dados são sincronizados automaticamente com os pedidos e com o E-Cardápio.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleSaveProduct}>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium">Nome *</label>
                  <Input
                    required
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    placeholder="Ex.: Pizza Margherita Especial"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Categoria</label>
                  <Select
                    value={pCategory}
                    onValueChange={(v) => setPCategory(v ?? "")}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        {categories.find((c) => c.id === pCategory)?.name ||
                          "Selecione"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">SKU / Emoji</label>
                  <div className="flex gap-2">
                    <Input
                      value={pSku}
                      onChange={(e) => setPSku(e.target.value)}
                      placeholder="SKU"
                    />
                    <Input
                      value={pEmoji}
                      onChange={(e) => setPEmoji(e.target.value)}
                      className="w-16 text-center"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Preço (R$) *</label>
                  <Input
                    required
                    value={pPrice}
                    onChange={(e) => setPPrice(e.target.value)}
                    placeholder="49,90"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Preço promocional (R$)
                  </label>
                  <Input
                    value={pPromo}
                    onChange={(e) => setPPromo(e.target.value)}
                    placeholder="Opcional"
                  />
                </div>
                {!editingProduct && (
                  <div>
                    <label className="mb-1 block text-xs font-medium">
                      Estoque inicial
                    </label>
                    <Input
                      type="number"
                      min={0}
                      value={pStock}
                      onChange={(e) => setPStock(e.target.value)}
                    />
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Estoque mínimo
                  </label>
                  <Input
                    type="number"
                    min={0}
                    value={pMinStock}
                    onChange={(e) => setPMinStock(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Descrição</label>
                <Textarea
                  value={pDesc}
                  onChange={(e) => setPDesc(e.target.value)}
                  placeholder="Ingredientes e diferenciais..."
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium">Imagem do produto</label>
                {pImageUrl && isBase64DataUri(pImageUrl) ? (
                  <div className="flex items-center justify-between gap-3 rounded-[8px] border bg-muted/30 p-2">
                    <div className="flex items-center gap-2.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={pImageUrl}
                        alt="Preview"
                        className="size-11 rounded object-cover"
                      />
                      <div className="text-xs">
                        <p className="font-medium">Imagem comprimida (Base64)</p>
                        <p className="text-[11px] text-muted-foreground">
                          {formatFileBytes(estimateBase64Bytes(pImageUrl))}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[8px] border bg-background px-2.5 text-xs font-medium hover:bg-muted">
                        {uploadingImg ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Upload className="size-3.5" />
                        )}
                        Trocar
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => {
                            void handleImageUpload(e.target.files?.[0])
                            e.target.value = ""
                          }}
                        />
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 text-xs text-destructive hover:text-destructive"
                        onClick={() => setPImageUrl("")}
                      >
                        Remover
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Input
                      value={pImageUrl}
                      onChange={(e) => setPImageUrl(e.target.value)}
                      placeholder="URL ou faça upload (compressão automática)"
                    />
                    <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border px-3 text-xs font-medium hover:bg-muted">
                      {uploadingImg ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Upload className="size-3.5" />
                      )}
                      Upload
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="hidden"
                        onChange={(e) => {
                          void handleImageUpload(e.target.files?.[0])
                          e.target.value = ""
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>

              {ingredients.length > 0 && (
                <div className="space-y-2 rounded-[8px] border p-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <label className="block text-xs font-semibold">
                        Ficha técnica (insumos descontados na cozinha)
                      </label>
                      <p className="text-[11px] text-muted-foreground">
                        Ex.: 1 un Pão Brioche + 1 un Hambúrguer + 80 g Bacon
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 text-xs"
                      onClick={() =>
                        setPRecipe((prev) => [
                          ...prev,
                          { ingredientId: ingredients[0].id, quantity: "1" },
                        ])
                      }
                    >
                      <Plus className="size-3" />
                      Insumo
                    </Button>
                  </div>
                  {pRecipe.length > 0 && (
                    <div className="space-y-1.5">
                      {pRecipe.map((row, idx) => {
                        const ing = ingredients.find((i) => i.id === row.ingredientId)
                        return (
                          <div
                            key={idx}
                            className="grid grid-cols-[1fr_90px_auto] items-center gap-1.5"
                          >
                            <Select
                              value={row.ingredientId}
                              onValueChange={(v) =>
                                setPRecipe((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? { ...item, ingredientId: v ?? item.ingredientId }
                                      : item
                                  )
                                )
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue>
                                  {ing
                                    ? `${ing.name} (${ing.unitLabel})`
                                    : "Selecione insumo"}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                {ingredients.map((opt) => (
                                  <SelectItem key={opt.id} value={opt.id}>
                                    {opt.name} ({opt.unitLabel})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Input
                              type="number"
                              step="any"
                              min={0.01}
                              value={row.quantity}
                              onChange={(e) =>
                                setPRecipe((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? { ...item, quantity: e.target.value }
                                      : item
                                  )
                                )
                              }
                              className="h-8 text-xs"
                              placeholder={ing?.unitLabel || "Qtd"}
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-8 text-destructive"
                              onClick={() =>
                                setPRecipe((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}

              {modifierGroups.length > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Grupos de adicionais vinculados
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {modifierGroups.map((g) => {
                      const active = pModGroups.includes(g.id)
                      return (
                        <Button
                          key={g.id}
                          type="button"
                          size="sm"
                          variant={active ? "default" : "outline"}
                          className="h-7 text-xs"
                          onClick={() =>
                            setPModGroups((prev) =>
                              active
                                ? prev.filter((id) => id !== g.id)
                                : [...prev, g.id]
                            )
                          }
                        >
                          {g.name}
                        </Button>
                      )
                    })}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between rounded-[8px] border p-2.5 text-xs">
                <span>Controlar estoque automaticamente</span>
                <Switch checked={pTrackStock} onCheckedChange={setPTrackStock} />
              </div>
              <div className="flex items-center justify-between rounded-[8px] border p-2.5 text-xs">
                <span>Destacar no cardápio</span>
                <Switch checked={pFeatured} onCheckedChange={setPFeatured} />
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setProdDialogOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                  Salvar produto
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Stock Movement Dialog */}
        <Dialog
          open={Boolean(stockTarget)}
          onOpenChange={(o) => !o && setStockTarget(null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Movimentar estoque</DialogTitle>
              <DialogDescription>
                {stockTarget?.name} · Saldo atual: {stockTarget?.stockQty} unidades
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleStockSubmit}>
              <Select value={stockType} onValueChange={(v) => setStockType(v ?? "IN")}>
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {stockType === "IN"
                      ? "Entrada (+)"
                      : stockType === "OUT"
                        ? "Saída (-)"
                        : "Ajuste direto (=)"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="IN">Entrada (+)</SelectItem>
                  <SelectItem value="OUT">Saída (-)</SelectItem>
                  <SelectItem value="ADJUSTMENT">Ajuste direto (=)</SelectItem>
                </SelectContent>
              </Select>
              <Input
                type="number"
                required
                min={stockType === "ADJUSTMENT" ? 0 : 1}
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
                placeholder={
                  stockType === "ADJUSTMENT"
                    ? "Novo saldo em estoque (permite 0)"
                    : "Quantidade"
                }
              />
              <Input
                required
                value={stockReason}
                onChange={(e) => setStockReason(e.target.value)}
                placeholder="Motivo (ex.: Reposição de fornecedor)"
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStockTarget(null)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  Confirmar movimentação
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Category Dialog */}
        <Dialog open={catDialogOpen} onOpenChange={setCatDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {editingCategory ? "Editar categoria" : "Nova categoria"}
              </DialogTitle>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleSaveCategory}>
              <Input
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Nome da categoria"
              />
              <Input
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
                placeholder="Descrição (opcional)"
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCatDialogOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  {editingCategory ? "Salvar alterações" : "Criar categoria"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Combo Dialog */}
        <Dialog open={comboDialogOpen} onOpenChange={setComboDialogOpen}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Novo combo promocional</DialogTitle>
              <DialogDescription>
                Combine itens do catálogo com preço promocional único.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleCreateCombo}>
              <Input
                required
                value={comboName}
                onChange={(e) => setComboName(e.target.value)}
                placeholder="Nome do combo (ex.: Combo Casal) *"
              />
              <Input
                required
                value={comboPrice}
                onChange={(e) => setComboPrice(e.target.value)}
                placeholder="Preço do combo (R$, ex.: 89,90) *"
              />
              <Textarea
                value={comboDesc}
                onChange={(e) => setComboDesc(e.target.value)}
                placeholder="Descrição do combo (opcional)"
              />
              <div>
                <label className="mb-1.5 block text-xs font-medium">
                  Produtos incluídos *
                </label>
                <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-[8px] border p-2">
                  {products.map((p) => {
                    const qty = comboProductIds[p.id] ?? 0
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate">
                          {p.emoji} {p.name}
                        </span>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            className="size-6"
                            onClick={() =>
                              setComboProductIds((prev) => ({
                                ...prev,
                                [p.id]: Math.max(0, (prev[p.id] ?? 0) - 1),
                              }))
                            }
                          >
                            -
                          </Button>
                          <span className="w-5 text-center font-semibold">{qty}</span>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            className="size-6"
                            onClick={() =>
                              setComboProductIds((prev) => ({
                                ...prev,
                                [p.id]: Math.min(20, (prev[p.id] ?? 0) + 1),
                              }))
                            }
                          >
                            +
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setComboDialogOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                  Salvar combo
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Modifier Group Dialog */}
        <Dialog open={modDialogOpen} onOpenChange={setModDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Novo grupo de adicionais</DialogTitle>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleCreateModifierGroup}>
              <Input
                required
                value={modName}
                onChange={(e) => setModName(e.target.value)}
                placeholder="Nome do grupo (ex.: Escolha o molho)"
              />
              <div className="flex items-center justify-between rounded border p-2.5 text-xs">
                <span>Seleção obrigatória</span>
                <Switch checked={modRequired} onCheckedChange={setModRequired} />
              </div>
              <Input
                type="number"
                min={1}
                value={modMax}
                onChange={(e) => setModMax(e.target.value)}
                placeholder="Máximo de opções"
              />
              <div>
                <label className="mb-1 block text-xs font-medium">
                  Opções (uma por linha: Nome;Preço)
                </label>
                <Textarea
                  rows={4}
                  value={modItemsText}
                  onChange={(e) => setModItemsText(e.target.value)}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setModDialogOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  Salvar grupo
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        {/* Ingredient Create/Edit Dialog */}
        <Dialog open={ingDialogOpen} onOpenChange={setIngDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {editingIngredient ? "Editar insumo" : "Novo insumo da cozinha"}
              </DialogTitle>
              <DialogDescription>
                Cadastre matérias-primas (pão, bacon, carne, queijo) para baixa automática durante o preparo.
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleSaveIngredient}>
              <Input
                required
                value={ingName}
                onChange={(e) => setIngName(e.target.value)}
                placeholder="Nome do insumo (ex.: Bacon Artesanal Defumado) *"
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  value={ingSku}
                  onChange={(e) => setIngSku(e.target.value)}
                  placeholder="Código / SKU (opcional)"
                />
                <Select value={ingUnit} onValueChange={(v) => setIngUnit(v ?? "UN")}>
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {INGREDIENT_UNITS.find((u) => u.value === ingUnit)?.label || ingUnit}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {INGREDIENT_UNITS.map((u) => (
                      <SelectItem key={u.value} value={u.value}>
                        {u.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {!editingIngredient && (
                  <div>
                    <label className="mb-1 block text-xs font-medium">
                      Saldo inicial
                    </label>
                    <Input
                      type="number"
                      step="any"
                      min={0}
                      value={ingStockQty}
                      onChange={(e) => setIngStockQty(e.target.value)}
                    />
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Estoque mínimo (alerta)
                  </label>
                  <Input
                    type="number"
                    step="any"
                    min={0}
                    value={ingMinStock}
                    onChange={(e) => setIngMinStock(e.target.value)}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIngDialogOpen(false)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  {editingIngredient ? "Salvar alterações" : "Cadastrar insumo"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Ingredient Stock Movement Dialog */}
        <Dialog
          open={Boolean(ingStockTarget)}
          onOpenChange={(o) => !o && setIngStockTarget(null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Movimentar estoque de insumo</DialogTitle>
              <DialogDescription>
                {ingStockTarget?.name} · Saldo atual: {ingStockTarget?.stockQty}{" "}
                {ingStockTarget?.unitLabel}
              </DialogDescription>
            </DialogHeader>
            <form className="space-y-3" onSubmit={handleIngredientStockSubmit}>
              <Select
                value={ingMoveType}
                onValueChange={(v) =>
                  setIngMoveType((v as "IN" | "OUT" | "ADJUSTMENT") ?? "IN")
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {ingMoveType === "IN"
                      ? "Entrada / Compra (+)"
                      : ingMoveType === "OUT"
                        ? "Saída / Perda (-)"
                        : "Ajuste direto (=)"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="IN">Entrada / Compra (+)</SelectItem>
                  <SelectItem value="OUT">Saída / Perda (-)</SelectItem>
                  <SelectItem value="ADJUSTMENT">Ajuste direto (=)</SelectItem>
                </SelectContent>
              </Select>
              <Input
                type="number"
                step="any"
                required
                min={ingMoveType === "ADJUSTMENT" ? 0 : 0.01}
                value={ingMoveQty}
                onChange={(e) => setIngMoveQty(e.target.value)}
                placeholder={`Quantidade (${ingStockTarget?.unitLabel || "un"})`}
              />
              <Input
                required
                value={ingMoveReason}
                onChange={(e) => setIngMoveReason(e.target.value)}
                placeholder="Motivo (ex.: Compra fornecedor, inventário)"
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIngStockTarget(null)}
                >
                  Cancelar
                </Button>
                <Button type="submit" disabled={saving}>
                  Confirmar movimentação
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </SidebarInset>
    </SidebarProvider>
  )
}
