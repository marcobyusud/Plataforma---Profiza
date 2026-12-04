"use client"

import * as React from "react"
import QRCode from "qrcode"

/**
 * Generates a real, ISO/IEC 18004 compliant, camera-scannable SVG QR Code
 * synchronously using `qrcode.create()`.
 */
export function ProfizaQrCode({
  value,
  size = 180,
}: {
  value: string
  size?: number
}) {
  const { modulesCount, pathData } = React.useMemo(() => {
    const safeValue = value?.trim() || "https://profiza.com.br"
    try {
      const qr = QRCode.create(safeValue, { errorCorrectionLevel: "M" })
      const count = qr.modules.size
      const data = qr.modules.data
      const cmds: string[] = []
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (data[r * count + c]) {
            cmds.push(`M${c},${r}h1v1h-1z`)
          }
        }
      }
      return { modulesCount: count, pathData: cmds.join("") }
    } catch {
      return { modulesCount: 21, pathData: "" }
    }
  }, [value])

  const quietZone = 3
  const viewSize = modulesCount + quietZone * 2

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      shapeRendering="crispEdges"
      className="rounded-[8px] border bg-white p-2 shadow-xs"
      role="img"
      aria-label={`QR Code para ${value}`}
    >
      <rect width={viewSize} height={viewSize} fill="#ffffff" />
      <g transform={`translate(${quietZone}, ${quietZone})`}>
        <path d={pathData} fill="#0f172a" />
      </g>
    </svg>
  )
}
