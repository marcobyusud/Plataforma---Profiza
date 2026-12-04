"use client"

/**
 * Pre-compresses raster images (JPEG/PNG/WebP) directly in the browser using Canvas -> WebP
 * before sending to `/api/uploads`, dramatically cutting upload bandwidth and latency.
 * Non-image files (PDF, audio) and animated GIFs are returned untouched for server processing.
 */
export async function compressImageBeforeUpload(
  file: File,
  options?: { maxWidth?: number; maxHeight?: number; quality?: number }
): Promise<File> {
  if (typeof window === "undefined") return file
  const compressibleTypes = new Set(["image/jpeg", "image/png", "image/webp"])
  if (!compressibleTypes.has(file.type)) return file
  // Skip already-tiny images (< 35 KB)
  if (file.size < 35 * 1024) return file

  const maxWidth = options?.maxWidth ?? 1200
  const maxHeight = options?.maxHeight ?? 1200
  const quality = options?.quality ?? 0.8

  try {
    const bitmap = await createImageBitmap(file)
    try {
      const ratio = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height)
      const targetW = Math.max(1, Math.round(bitmap.width * ratio))
      const targetH = Math.max(1, Math.round(bitmap.height * ratio))

      const canvas = document.createElement("canvas")
      canvas.width = targetW
      canvas.height = targetH
      const ctx = canvas.getContext("2d")
      if (!ctx) return file

      ctx.drawImage(bitmap, 0, 0, targetW, targetH)
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", quality)
      )
      if (!blob || blob.size >= file.size) {
        return file
      }

      const baseName = file.name.replace(/\.[^.]+$/, "") || "imagem"
      return new File([blob], `${baseName}.webp`, {
        type: "image/webp",
        lastModified: Date.now(),
      })
    } finally {
      bitmap.close()
    }
  } catch {
    return file
  }
}

/**
 * Safely opens or downloads a Base64 data URI or regular URL.
 * Modern browsers block top-level navigation to `data:` URLs, so data URIs
 * are decoded to a temporary Blob URL for reliable download/viewing.
 */
export function openOrDownloadMediaUrl(url: string, filename?: string | null): void {
  if (typeof window === "undefined") return
  if (!url.startsWith("data:")) {
    window.open(url, "_blank", "noopener,noreferrer")
    return
  }

  try {
    const match = /^data:([^;]+);base64,(.+)$/.exec(url)
    if (!match) return
    const mime = match[1]
    const binary = window.atob(match[2])
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    const blob = new Blob([bytes], { type: mime })
    const blobUrl = URL.createObjectURL(blob)

    const a = document.createElement("a")
    a.href = blobUrl
    a.download = filename || "anexo"
    a.rel = "noreferrer"
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000)
  } catch {
    // ignore malformed URI
  }
}
