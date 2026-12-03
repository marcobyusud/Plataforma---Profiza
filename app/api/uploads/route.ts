import fs from "node:fs/promises"
import path from "node:path"
import { NextResponse, type NextRequest } from "next/server"
import { requireAuth, validateOriginForMutation } from "@/lib/auth/session"
import { generateToken } from "@/lib/security/crypto"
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

const MAX_SIZE_BYTES = 5 * 1024 * 1024 // 5MB

function verifyMagicBytes(mime: string, buf: Buffer): boolean {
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
  return true
}

export async function POST(req: NextRequest) {
  try {
    validateOriginForMutation(req)
    const actor = await requireAuth(req)

    const formData = await req.formData()
    const file = formData.get("file")
    if (!(file instanceof File)) {
      throw new ValidationError("Nenhum arquivo enviado.")
    }

    if (file.size === 0 || file.size > MAX_SIZE_BYTES) {
      throw new ValidationError("Arquivo deve ter entre 1 byte e 5 MB.")
    }

    const ext = ALLOWED_MIME[file.type]
    if (!ext) {
      throw new ValidationError(
        "Tipo de arquivo não permitido. Aceitos: JPG, PNG, WEBP, GIF, PDF, MP3, OGG."
      )
    }

    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)
    if (!verifyMagicBytes(file.type, buffer)) {
      throw new ValidationError("Conteúdo do arquivo não corresponde ao tipo informado.")
    }

    const safeTenantFolder = actor.tenantId.replace(/[^a-zA-Z0-9_-]/g, "")
    const filename = `${Date.now()}-${generateToken(8)}${ext}`
    const dir = path.join(process.cwd(), "public", "uploads", safeTenantFolder)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, filename), buffer)

    return NextResponse.json(
      {
        url: `/uploads/${safeTenantFolder}/${filename}`,
        filename: file.name,
        mimeType: file.type,
        size: file.size,
      },
      { status: 201 }
    )
  } catch (error) {
    return handleApiError(error, "POST /api/uploads")
  }
}
