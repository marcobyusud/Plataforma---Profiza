import sharp from "sharp"
import { logger } from "@/lib/logger"
import { ValidationError } from "@/lib/errors"

export type MediaPurpose = "product" | "logo" | "banner" | "chat" | "default"

interface CompressionProfile {
  maxWidth: number
  maxHeight: number
  quality: number
  effort: number
}

const PROFILES: Record<MediaPurpose, CompressionProfile> = {
  logo: { maxWidth: 512, maxHeight: 512, quality: 80, effort: 5 },
  product: { maxWidth: 1000, maxHeight: 1000, quality: 78, effort: 5 },
  banner: { maxWidth: 1440, maxHeight: 640, quality: 80, effort: 5 },
  chat: { maxWidth: 1280, maxHeight: 1280, quality: 76, effort: 5 },
  default: { maxWidth: 1200, maxHeight: 1200, quality: 78, effort: 5 },
}

const MAX_BINARY_BASE64_BYTES = 2.5 * 1024 * 1024 // 2.5 MB max binary for non-image Base64

export interface CompressedMediaResult {
  buffer: Buffer
  mimeType: string
  extension: string
  dataUri: string
  originalSize: number
  compressedSize: number
  base64Size: number
  savingsPercent: number
}

function toExtension(mimeType: string, fallback: string): string {
  const map: Record<string, string> = {
    "image/webp": ".webp",
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "application/pdf": ".pdf",
    "audio/mpeg": ".mp3",
    "audio/ogg": ".ogg",
    "audio/webm": ".webm",
  }
  return map[mimeType] || fallback
}

/**
 * Optimizes and compresses uploaded media before encoding as Base64 (or saving to storage).
 * - JPEG / PNG / WebP: EXIF auto-orient, metadata stripped, resized inside profile bounds, converted to WebP.
 * - GIF: attempts animated WebP compression and keeps whichever output is smaller.
 * - PDF / Audio: preserved without corruption, capped at 2.5 MB for lean Base64 persistence.
 */
export async function compressMediaBuffer(params: {
  buffer: Buffer
  mimeType: string
  extension: string
  purpose?: MediaPurpose
}): Promise<CompressedMediaResult> {
  const originalSize = params.buffer.length
  const purpose = params.purpose ?? "default"
  const profile = PROFILES[purpose] ?? PROFILES.default

  let finalBuffer = params.buffer
  let finalMime = params.mimeType

  const isRasterImage =
    params.mimeType === "image/jpeg" ||
    params.mimeType === "image/png" ||
    params.mimeType === "image/webp"

  if (isRasterImage) {
    try {
      const optimized = await sharp(params.buffer, { failOn: "none" })
        .rotate()
        .resize({
          width: profile.maxWidth,
          height: profile.maxHeight,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({
          quality: profile.quality,
          effort: profile.effort,
          smartSubsample: true,
        })
        .toBuffer()

      // Use optimized WebP unless input was already a smaller WebP
      if (params.mimeType !== "image/webp" || optimized.length < params.buffer.length) {
        finalBuffer = optimized
        finalMime = "image/webp"
      }
    } catch (err) {
      logger.warn("Sharp raster compression fallback to original buffer", {
        mimeType: params.mimeType,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  } else if (params.mimeType === "image/gif") {
    try {
      const optimizedGif = await sharp(params.buffer, {
        animated: true,
        failOn: "none",
      })
        .resize({
          width: Math.min(profile.maxWidth, 800),
          height: Math.min(profile.maxHeight, 800),
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: 74, effort: 4 })
        .toBuffer()

      if (optimizedGif.length < params.buffer.length) {
        finalBuffer = optimizedGif
        finalMime = "image/webp"
      }
    } catch (err) {
      logger.warn("Sharp GIF compression fallback to original buffer", {
        message: err instanceof Error ? err.message : String(err),
      })
    }
  } else if (finalBuffer.length > MAX_BINARY_BASE64_BYTES) {
    throw new ValidationError(
      "Arquivos PDF ou áudio devem ter no máximo 2,5 MB para armazenamento em Base64."
    )
  }

  const base64Body = finalBuffer.toString("base64")
  const dataUri = `data:${finalMime};base64,${base64Body}`
  const compressedSize = finalBuffer.length
  const savingsPercent =
    originalSize > 0
      ? Math.max(0, Math.round(((originalSize - compressedSize) / originalSize) * 100))
      : 0

  return {
    buffer: finalBuffer,
    mimeType: finalMime,
    extension: toExtension(finalMime, params.extension),
    dataUri,
    originalSize,
    compressedSize,
    base64Size: dataUri.length,
    savingsPercent,
  }
}
