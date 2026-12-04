import { NextResponse, type NextRequest } from "next/server"
import { requireAuth, validateOriginForMutation } from "@/lib/auth/session"
import { checkRateLimit } from "@/lib/security/rate-limit"
import { uploadTenantFile } from "@/lib/storage/storage.service"
import type { MediaPurpose } from "@/lib/storage/media-compression"
import { handleApiError, ValidationError } from "@/lib/errors"

const ALLOWED_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "application/pdf": ".pdf",
  "audio/mpeg": ".mp3",
  "audio/ogg": ".ogg",
  "audio/webm": ".webm",
}

const VALID_PURPOSES = new Set<MediaPurpose>([
  "product",
  "logo",
  "banner",
  "chat",
  "default",
])

const MAX_IMAGE_INPUT_BYTES = 10 * 1024 * 1024 // 10 MB raw photo -> compressed to ~40-150 KB WebP Base64
const MAX_OTHER_INPUT_BYTES = 3 * 1024 * 1024 // 3 MB for PDF / audio

export function verifyMagicBytes(mime: string, buf: Buffer): boolean {
  if (buf.length < 4) return false
  if (mime === "image/jpeg") return buf[0] === 0xff && buf[1] === 0xd8
  if (mime === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  }
  if (mime === "image/gif") return buf.toString("ascii", 0, 3) === "GIF"
  if (mime === "image/webp") {
    return (
      buf.length >= 12 &&
      buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WEBP"
    )
  }
  if (mime === "application/pdf") return buf.toString("ascii", 0, 4) === "%PDF"
  if (mime === "audio/ogg") return buf.toString("ascii", 0, 4) === "OggS"
  if (mime === "audio/webm") {
    // EBML header: 1A 45 DF A3
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3
  }
  if (mime === "audio/mpeg") {
    // ID3 tag or MPEG sync frame (FF FB / FF F3 / FF F2 / FF E3)
    const isId3 = buf.toString("ascii", 0, 3) === "ID3"
    const isFrameSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0
    return isId3 || isFrameSync
  }
  return false
}

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requireAuth(req)
    checkRateLimit(`uploads:${actor.tenantId}:${actor.userId}`, 30, 5 * 60 * 1000)

    const formData = await req.formData()
    const file = formData.get("file")
    const scope = String(formData.get("scope") || "public")
    const rawPurpose = String(formData.get("purpose") || "default") as MediaPurpose
    const purpose: MediaPurpose = VALID_PURPOSES.has(rawPurpose)
      ? rawPurpose
      : "default"

    if (!(file instanceof File)) {
      throw new ValidationError("Nenhum arquivo enviado.")
    }

    const ext = ALLOWED_MIME[file.type]
    if (!ext) {
      throw new ValidationError(
        "Tipo de arquivo não permitido. Aceitos: JPG, PNG, WEBP, GIF, PDF, MP3, OGG, WEBM."
      )
    }

    const maxBytes = file.type.startsWith("image/")
      ? MAX_IMAGE_INPUT_BYTES
      : MAX_OTHER_INPUT_BYTES
    if (file.size === 0 || file.size > maxBytes) {
      const limitLabel = file.type.startsWith("image/") ? "10 MB" : "3 MB"
      throw new ValidationError(`Arquivo deve ter entre 1 byte e ${limitLabel}.`)
    }

    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)
    if (!verifyMagicBytes(file.type, buffer)) {
      throw new ValidationError("Conteúdo do arquivo não corresponde ao tipo informado.")
    }

    const visibility =
      scope === "private" || file.type === "application/pdf" ? "private" : "public"

    const stored = await uploadTenantFile({
      tenantId: actor.tenantId,
      buffer,
      mimeType: file.type,
      extension: ext,
      visibility,
      purpose,
    })

    return NextResponse.json(
      {
        url: stored.url,
        provider: stored.provider,
        filename: file.name,
        mimeType: stored.mimeType,
        size: stored.compressedSize,
        originalSize: stored.originalSize,
        compressedSize: stored.compressedSize,
        base64Size: stored.base64Size,
        savingsPercent: stored.savingsPercent,
      },
      { status: 201 }
    )
  } catch (error) {
    return handleApiError(error, "POST /api/uploads")
  }
}
