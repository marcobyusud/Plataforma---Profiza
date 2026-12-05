"use client"

import { Boxes, Edit3, Star, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { ProfizaConfirmationDialog } from "./confirmation-dialog"
import { formatBRL } from "@/lib/utils/format"

export interface ProfizaProductItem {
  id: string
  categoryId: string | null
  categoryName: string
  name: string
  description: string | null
  sku: string | null
  imageUrl: string | null
  emoji: string
  priceCents: number
  promoPriceCents: number | null
  effectivePriceCents: number
  trackStock: boolean
  stockQty: number
  minStockQty: number
  stockStatus: "ACTIVE" | "LOW_STOCK" | "OUT_OF_STOCK"
  available: boolean
  active: boolean
  featured: boolean
  channels: string[]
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
    required: boolean
  }>
  recipe?: Array<{
    ingredientId: string
    ingredientName: string
    unit: string
    unitLabel: string
    quantity: number
    stockQty: number
  }>
}

interface ProfizaProductCardProps {
  product: ProfizaProductItem
  canWrite?: boolean
  canManageStock?: boolean
  canDelete?: boolean
  onEdit?: (product: ProfizaProductItem) => void
  onStock?: (product: ProfizaProductItem) => void
  onToggleAvailable?: (product: ProfizaProductItem, next: boolean) => void
  onDelete?: (product: ProfizaProductItem) => Promise<void>
}

export function ProfizaProductCard({
  product,
  canWrite,
  canManageStock,
  canDelete,
  onEdit,
  onStock,
  onToggleAvailable,
  onDelete,
}: ProfizaProductCardProps) {
  const statusBadge =
    product.stockStatus === "OUT_OF_STOCK"
      ? {
          label: "Sem estoque",
          cls: "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300",
        }
      : product.stockStatus === "LOW_STOCK"
        ? {
            label: "Estoque baixo",
            cls: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300",
          }
        : product.available
          ? {
              label: "Ativo",
              cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300",
            }
          : {
              label: "Pausado",
              cls: "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
            }

  return (
    <Card className="flex flex-col overflow-hidden rounded-[8px]">
      <div className="relative grid h-36 place-items-center overflow-hidden bg-muted/70">
        {product.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={product.imageUrl}
            alt={product.name}
            className="size-full object-cover"
          />
        ) : (
          <span className="text-5xl">{product.emoji || "🍽️"}</span>
        )}
        {product.featured && (
          <Badge className="absolute left-2 top-2 gap-1 bg-amber-500 text-[10px] text-white hover:bg-amber-500">
            <Star className="size-3 fill-current" />
            Destaque
          </Badge>
        )}
        <Badge
          variant="outline"
          className={`absolute right-2 top-2 text-[10px] ${statusBadge.cls}`}
        >
          {statusBadge.label}
        </Badge>
      </div>

      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="truncate text-sm">{product.name}</CardTitle>
            <p className="truncate text-xs text-muted-foreground">
              {product.categoryName}
              {product.sku ? ` · ${product.sku}` : ""}
            </p>
          </div>
          {canWrite && onToggleAvailable && (
            <Switch
              checked={product.available}
              onCheckedChange={(checked) => onToggleAvailable(product, checked)}
              aria-label={`Disponibilidade de ${product.name}`}
            />
          )}
        </div>
      </CardHeader>

      <CardContent className="mt-auto space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <div className="flex items-baseline gap-1.5">
              <p className="text-base font-semibold">
                {formatBRL(product.effectivePriceCents)}
              </p>
              {product.promoPriceCents !== null && (
                <span className="text-xs text-muted-foreground line-through">
                  {formatBRL(product.priceCents)}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {product.trackStock
                ? `Estoque: ${product.stockQty} (mín. ${product.minStockQty})`
                : "Estoque ilimitado"}
            </p>
          </div>
          <div className="text-right text-[11px] text-muted-foreground">
            {product.variants.length > 0 && <div>{product.variants.length} var.</div>}
            {product.modifierGroups.length > 0 && (
              <div>{product.modifierGroups.length} adic.</div>
            )}
            {product.recipe && product.recipe.length > 0 && (
              <div className="text-primary">{product.recipe.length} insumos</div>
            )}
          </div>
        </div>

        {(canWrite || canManageStock || canDelete) && (
          <div className="flex items-center gap-1.5 border-t pt-2.5">
            {canWrite && onEdit && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 flex-1 gap-1 text-xs"
                onClick={() => onEdit(product)}
              >
                <Edit3 className="size-3.5" />
                Editar
              </Button>
            )}
            {(canManageStock ?? canWrite) && onStock && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                onClick={() => onStock(product)}
                title="Movimentar estoque"
              >
                <Boxes className="size-3.5" />
                Estoque
              </Button>
            )}
            {canDelete && onDelete && (
              <ProfizaConfirmationDialog
                trigger={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 text-destructive hover:bg-destructive/10"
                    aria-label={`Excluir ${product.name}`}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                }
                title="Excluir produto"
                description={`Tem certeza que deseja excluir "${product.name}" do catálogo? O histórico de pedidos anteriores será preservado.`}
                confirmLabel="Excluir"
                destructive
                onConfirm={() => onDelete(product)}
              />
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
