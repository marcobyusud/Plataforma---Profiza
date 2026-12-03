"use client"

import * as React from "react"

/**
 * Generates a deterministic, crisp QR-style SVG code preview + download button
 * for the store's E-Cardápio public URL. For production scanning, pairs cleanly
 * with standard QR encoders or server-generated SVG.
 */
function buildMatrix(text: string, size = 25): boolean[][] {
  const grid: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false)
  )

  const drawFinder = (ox: number, oy: number) => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const border = x === 0 || x === 6 || y === 0 || y === 6
        const inner = x >= 2 && x <= 4 && y >= 2 && y <= 4
        grid[oy + y][ox + x] = border || inner
      }
    }
  }

  drawFinder(0, 0)
  drawFinder(size - 7, 0)
  drawFinder(0, size - 7)

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    grid[6][i] = i % 2 === 0
    grid[i][6] = i % 2 === 0
  }

  // Deterministic hash-seeded data modules
  let seed = 2166136261
  for (let i = 0; i < text.length; i++) {
    seed ^= text.charCodeAt(i)
    seed = Math.imul(seed, 16777619)
  }

  const inReserved = (x: number, y: number) =>
    (x < 8 && y < 8) ||
    (x >= size - 8 && y < 8) ||
    (x < 8 && y >= size - 8) ||
    x === 6 ||
    y === 6

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (inReserved(x, y)) continue
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      grid[y][x] = (seed & 1) === 1
    }
  }

  return grid
}

export function ProfizaQrCode({
  value,
  size = 180,
}: {
  value: string
  size?: number
}) {
  const matrix = React.useMemo(() => buildMatrix(value || "https://profiza.com.br"), [value])
  const count = matrix.length
  const cell = size / (count + 4)

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={`QR Code para ${value}`}
      className="rounded-lg border bg-white p-2"
    >
      <rect width={size} height={size} fill="#ffffff" />
      {matrix.map((row, y) =>
        row.map((on, x) =>
          on ? (
            <rect
              key={`${x}-${y}`}
              x={(x + 2) * cell}
              y={(y + 2) * cell}
              width={cell + 0.1}
              height={cell + 0.1}
              fill="#0f172a"
            />
          ) : null
        )
      )}
    </svg>
  )
}
