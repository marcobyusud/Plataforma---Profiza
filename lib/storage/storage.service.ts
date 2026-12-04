import fs from "node:fs/promises"
import path from "node:path"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { generateToken } from "@/lib/security/crypto"
import { isProduction } from "@/lib/env"
import { logger } from "@/lib/logger"
import { ValidationError } from "@/lib/errors"
import {
  compressMediaBuffer,
  type MediaPurpose,
} from "@/lib/storage/media-compression"

const PUBLIC_BUCKET = process.env.SUPABASE_STORAGE_PUBLIC_BUCKET || "profiza-public"
const PRIVATE_BUCKET = process.env.SUPABASE_STORAGE_PRIVATE_BUCKET || "profiza-private"

let cachedSupabase: SupabaseClient | null = null

function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL?.trim()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !key) return null
  if (!cachedSupabase) {
    cachedSupabase = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  }
  return cachedSupabase
}

export function isSupabaseStorageConfigured(): boolean {
  return Boolean(
    process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  )
}

export function getActiveStorageDriver(): "base64" | "supabase" | "local" {
  const requested = (process.env.STORAGE_DRIVER || "base64").trim().toLowerCase()
  if (requested === "supabase" && isSupabaseStorageConfigured()) {
    return "supabase"
  }
  if (requested === "local") {
    return "local"
  }
  return "base64"
}

export interface StoredFileResult {
  url: string
  storagePath: string
  bucket: string
  provider: "base64" | "supabase" | "local"
  mimeType: string
  originalSize: number
  compressedSize: number
  base64Size: number
  savingsPercent: number
}

/**
 * Compresses uploaded media (images resized & converted to WebP via sharp) and stores it:
 * - Default (`STORAGE_DRIVER=base64`): returns a lightweight compressed Base64 Data URI
 *   persisted directly in PostgreSQL / Supabase (zero external disk dependency on Railway).
 * - Optional (`STORAGE_DRIVER=supabase`): uploads the compressed binary to Supabase Storage.
 * - Optional (`STORAGE_DRIVER=local`): saves compressed binary to local `public/uploads/`.
 */
export async function uploadTenantFile(params: {
  tenantId: string
  buffer: Buffer
  mimeType: string
  extension: string
  visibility?: "public" | "private"
  purpose?: MediaPurpose
}): Promise<StoredFileResult> {
  const compressed = await compressMediaBuffer({
    buffer: params.buffer,
    mimeType: params.mimeType,
    extension: params.extension,
    purpose: params.purpose,
  })

  const driver = getActiveStorageDriver()
  const safeTenant = params.tenantId.replace(/[^a-zA-Z0-9_-]/g, "")
  const filename = `${Date.now()}-${generateToken(8)}${compressed.extension}`
  const objectPath = `${safeTenant}/${filename}`

  if (driver === "base64") {
    return {
      url: compressed.dataUri,
      storagePath: `base64://${objectPath}`,
      bucket: "database-base64",
      provider: "base64",
      mimeType: compressed.mimeType,
      originalSize: compressed.originalSize,
      compressedSize: compressed.compressedSize,
      base64Size: compressed.base64Size,
      savingsPercent: compressed.savingsPercent,
    }
  }

  const visibility = params.visibility ?? "public"
  const bucket = visibility === "private" ? PRIVATE_BUCKET : PUBLIC_BUCKET

  if (driver === "supabase") {
    const supabase = getSupabaseAdmin()
    if (supabase) {
      const { error } = await supabase.storage
        .from(bucket)
        .upload(objectPath, compressed.buffer, {
          contentType: compressed.mimeType,
          upsert: false,
          cacheControl: visibility === "public" ? "31536000" : "3600",
        })

      if (error) {
        logger.error("Supabase Storage upload failed", {
          bucket,
          objectPath,
          message: error.message,
        })
        throw new ValidationError(
          `Falha ao salvar arquivo no Supabase Storage: ${error.message}`
        )
      }

      if (visibility === "private") {
        const { data: signed, error: signErr } = await supabase.storage
          .from(bucket)
          .createSignedUrl(objectPath, 60 * 60 * 24 * 7, {
            download: compressed.mimeType === "application/pdf" ? true : undefined,
          })
        if (signErr || !signed?.signedUrl) {
          throw new ValidationError("Não foi possível gerar URL assinada do arquivo.")
        }
        return {
          url: signed.signedUrl,
          storagePath: objectPath,
          bucket,
          provider: "supabase",
          mimeType: compressed.mimeType,
          originalSize: compressed.originalSize,
          compressedSize: compressed.compressedSize,
          base64Size: compressed.base64Size,
          savingsPercent: compressed.savingsPercent,
        }
      }

      const { data: pub } = supabase.storage.from(bucket).getPublicUrl(objectPath)
      return {
        url: pub.publicUrl,
        storagePath: objectPath,
        bucket,
        provider: "supabase",
        mimeType: compressed.mimeType,
        originalSize: compressed.originalSize,
        compressedSize: compressed.compressedSize,
        base64Size: compressed.base64Size,
        savingsPercent: compressed.savingsPercent,
      }
    }
  }

  if (isProduction()) {
    logger.warn(
      "Saving upload to local filesystem in production; prefer STORAGE_DRIVER=base64 or STORAGE_DRIVER=supabase"
    )
  }

  const dir = path.join(process.cwd(), "public", "uploads", safeTenant)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, filename), compressed.buffer)

  return {
    url: `/uploads/${safeTenant}/${filename}`,
    storagePath: objectPath,
    bucket: "local",
    provider: "local",
    mimeType: compressed.mimeType,
    originalSize: compressed.originalSize,
    compressedSize: compressed.compressedSize,
    base64Size: compressed.base64Size,
    savingsPercent: compressed.savingsPercent,
  }
}
