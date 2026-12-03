import { formatBRL, formatDateTimeBR } from "@/lib/utils/format"
import {
  ORIGIN_LABELS,
  PAYMENT_METHOD_LABELS,
  type ProfizaOrderSummary,
} from "./order-card"

export function printOrderTicket(
  order: ProfizaOrderSummary,
  mode: "kitchen" | "receipt" = "kitchen",
  storeName = "Profiza"
) {
  if (typeof window === "undefined") return

  const win = window.open("", "_blank", "width=380,height=640")
  if (!win) return

  const itemsHtml = order.items
    .map((item) => {
      const variant = item.variantName ? ` (${item.variantName})` : ""
      const modsHtml =
        item.modifiers && item.modifiers.length > 0
          ? `<div class="mods">${item.modifiers
              .map((m) => `+ ${m.name} (${formatBRL(m.priceCents)})`)
              .join("<br/>")}</div>`
          : ""
      const obsHtml = item.observations
        ? `<div class="obs">OBS: ${item.observations}</div>`
        : ""
      const priceCol =
        mode === "receipt"
          ? `<span class="right">${formatBRL(item.totalCents)}</span>`
          : ""
      return `
        <div class="item">
          <div class="row">
            <strong>${item.quantity}x ${item.productName}${variant}</strong>
            ${priceCol}
          </div>
          ${modsHtml}
          ${obsHtml}
        </div>
      `
    })
    .join("")

  const address = order.deliveryAddress
    ? `${order.deliveryAddress.street || ""}, ${order.deliveryAddress.number || ""} ${order.deliveryAddress.complement || ""} - ${order.deliveryAddress.neighborhood || ""}`
    : "Retirada / Não informado"

  const totalsHtml =
    mode === "receipt"
      ? `
        <div class="divider"></div>
        <div class="row"><span>Subtotal</span><span>${formatBRL(order.subtotalCents)}</span></div>
        <div class="row"><span>Taxa entrega</span><span>${formatBRL(order.deliveryFeeCents)}</span></div>
        ${order.discountCents > 0 ? `<div class="row"><span>Desconto</span><span>-${formatBRL(order.discountCents)}</span></div>` : ""}
        <div class="row total"><strong>TOTAL</strong><strong>${formatBRL(order.totalCents)}</strong></div>
        <div class="row"><span>Pagamento</span><span>${PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod}</span></div>
      `
      : ""

  win.document.write(`
    <!doctype html>
    <html lang="pt-BR">
      <head>
        <meta charset="utf-8" />
        <title>${mode === "kitchen" ? "Comanda Cozinha" : "Recibo"} ${order.code}</title>
        <style>
          body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; width: 76mm; margin: 0 auto; padding: 10px; color: #0f172a; font-size: 12px; }
          .center { text-align: center; }
          .title { font-size: 16px; font-weight: 700; margin: 0; }
          .code { font-size: 20px; font-weight: 800; margin: 6px 0; }
          .divider { border-top: 1px dashed #334155; margin: 8px 0; }
          .row { display: flex; justify-content: space-between; gap: 8px; }
          .item { margin-bottom: 8px; }
          .mods { padding-left: 10px; font-size: 11px; color: #334155; }
          .obs { padding-left: 10px; font-size: 11px; font-weight: 700; }
          .total { font-size: 14px; margin-top: 4px; }
          @media print { body { width: 100%; padding: 0; } }
        </style>
      </head>
      <body>
        <div class="center">
          <p class="title">${storeName}</p>
          <p>${mode === "kitchen" ? "*** COMANDA DE COZINHA ***" : "COMPROVANTE DE PEDIDO"}</p>
          <div class="code">${order.code}</div>
          <p>${formatDateTimeBR(order.createdAt)} · ${ORIGIN_LABELS[order.origin] || order.origin}</p>
        </div>
        <div class="divider"></div>
        <div><strong>Cliente:</strong> ${order.customerName}</div>
        ${order.customerPhone ? `<div><strong>Tel:</strong> ${order.customerPhone}</div>` : ""}
        <div><strong>Entrega:</strong> ${order.fulfillmentType === "PICKUP" ? "Retirada no local" : address}</div>
        ${order.notes ? `<div><strong>Obs. geral:</strong> ${order.notes}</div>` : ""}
        <div class="divider"></div>
        ${itemsHtml}
        ${totalsHtml}
        <div class="divider"></div>
        <div class="center">Profiza SaaS · Obrigado pela preferência!</div>
        <script>window.onload = function(){ window.print(); };</script>
      </body>
    </html>
  `)
  win.document.close()
}
