import { z } from "zod"

/**
 * Strictly whitelisted Base64 data URIs (explicitly disallows SVG/HTML/JS to prevent XSS).
 */
export const ALLOWED_MEDIA_DATA_URI_RE =
  /^data:(image\/(?:webp|jpeg|png|gif)|application\/pdf|audio\/(?:mpeg|ogg|webm));base64,[A-Za-z0-9+/=]+$/

/**
 * Maximum Base64 string length accepted by API routes (~3.3 MB binary payload).
 */
export const MAX_BASE64_MEDIA_CHARS = 4_500_000

export function isBase64DataUri(value: string | null | undefined): boolean {
  return Boolean(value && value.startsWith("data:"))
}

export function isSafeMediaUrl(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  if (trimmed.startsWith("data:")) {
    return (
      trimmed.length <= MAX_BASE64_MEDIA_CHARS &&
      ALLOWED_MEDIA_DATA_URI_RE.test(trimmed)
    )
  }
  if (trimmed.length > 2048) return false
  if (trimmed.startsWith("/uploads/")) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

export const mediaUrlSchema = z
  .string()
  .max(MAX_BASE64_MEDIA_CHARS, "Arquivo Base64 excede o tamanho máximo permitido.")
  .refine(isSafeMediaUrl, {
    message:
      "URL ou arquivo Base64 inválido. Envie uma imagem (WEBP, JPG, PNG, GIF), PDF ou áudio permitido.",
  })
  .nullable()
  .optional()

export function parseDataUri(
  dataUri: string
): { mimeType: string; buffer: Buffer } | null {
  const match = /^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/.exec(
    dataUri.trim()
  )
  if (!match) return null
  return {
    mimeType: match[1].toLowerCase(),
    buffer: Buffer.from(match[2], "base64"),
  }
}

export function estimateBase64Bytes(dataUri: string): number {
  const comma = dataUri.indexOf(",")
  if (comma < 0) return dataUri.length
  const b64 = dataUri.slice(comma + 1)
  return Math.floor((b64.length * 3) / 4)
}

export function formatFileBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(".", ",")} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2).replace(".", ",")} MB`
}
