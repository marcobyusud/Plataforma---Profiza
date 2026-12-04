import crypto from "node:crypto"

const PLACEHOLDER_SECRETS = new Set([
  "profiza-dev-only-encryption-key-replace-in-production",
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "replace-with-a-random-64-char-hex-secret",
  "replace-with-internal-secret-token",
  "profiza_whatsapp_verify_token_change_me",
])

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production"
}

export function isTestEnv(): boolean {
  return process.env.NODE_ENV === "test"
}

export function isPlaceholderSecret(value: string | undefined | null): boolean {
  if (!value) return true
  const trimmed = value.trim()
  if (!trimmed) return true
  return (
    PLACEHOLDER_SECRETS.has(trimmed) ||
    trimmed.toLowerCase().startsWith("replace-with-") ||
    trimmed.toLowerCase().startsWith("change-me")
  )
}

/**
 * Returns the canonical public application URL.
 * Supports Railway's automatic `RAILWAY_PUBLIC_DOMAIN` when `NEXT_PUBLIC_APP_URL` is omitted.
 */
export function getAppUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (configured) {
    return configured.replace(/\/+$/, "")
  }
  const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN?.trim()
  if (railwayDomain) {
    const withProtocol = /^https?:\/\//i.test(railwayDomain)
      ? railwayDomain
      : `https://${railwayDomain}`
    return withProtocol.replace(/\/+$/, "")
  }
  return "http://localhost:3000"
}

/**
 * Returns the 32-byte AES-256-GCM encryption key.
 * In production, fails closed if `ENCRYPTION_KEY` is missing, malformed, or a placeholder.
 */
export function getEncryptionKeyBytes(): Buffer {
  const raw = process.env.ENCRYPTION_KEY?.trim()
  if (raw && !isPlaceholderSecret(raw)) {
    if (raw.length >= 64 && /^[0-9a-fA-F]+$/.test(raw.slice(0, 64))) {
      return Buffer.from(raw.slice(0, 64), "hex")
    }
    if (!isProduction()) {
      return crypto.createHash("sha256").update(raw).digest()
    }
    throw new Error(
      "ENCRYPTION_KEY inválida em produção: informe 64 caracteres hexadecimais (32 bytes)."
    )
  }

  if (isProduction()) {
    throw new Error(
      "ENCRYPTION_KEY obrigatória em produção. Gere com: openssl rand -hex 32"
    )
  }

  const devSeed =
    raw ||
    process.env.SESSION_SECRET ||
    "profiza-dev-only-encryption-key-replace-in-production"
  return crypto.createHash("sha256").update(devSeed).digest()
}

export function getAllowedOrigins(): string[] {
  const envOrigins = (process.env.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean)

  const appUrl = getAppUrl()
  if (!envOrigins.includes(appUrl)) {
    envOrigins.push(appUrl)
  }
  return envOrigins
}

export interface EnvValidationReport {
  ok: boolean
  errors: string[]
  warnings: string[]
}

export function validateRuntimeEnv(): EnvValidationReport {
  const errors: string[] = []
  const warnings: string[] = []

  if (!process.env.DATABASE_URL?.trim()) {
    errors.push("DATABASE_URL não configurada.")
  }

  if (isProduction()) {
    const enc = process.env.ENCRYPTION_KEY?.trim()
    if (!enc || isPlaceholderSecret(enc)) {
      errors.push("ENCRYPTION_KEY ausente ou usando placeholder em produção.")
    } else if (enc.length < 64 || !/^[0-9a-fA-F]{64}$/.test(enc.slice(0, 64))) {
      errors.push("ENCRYPTION_KEY deve conter 64 caracteres hexadecimais (32 bytes).")
    }

    if (!process.env.NEXT_PUBLIC_APP_URL && !process.env.RAILWAY_PUBLIC_DOMAIN) {
      warnings.push("NEXT_PUBLIC_APP_URL não configurada em produção.")
    } else if (getAppUrl().includes("localhost")) {
      warnings.push("NEXT_PUBLIC_APP_URL aponta para localhost em produção.")
    }

    if (
      process.env.STORAGE_DRIVER === "supabase" &&
      (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    ) {
      warnings.push(
        "STORAGE_DRIVER=supabase definido sem SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — fallback para Base64."
      )
    }

    if (!process.env.RESEND_API_KEY && !(process.env.SMTP_HOST && process.env.SMTP_USER)) {
      warnings.push(
        "Nenhum provedor de e-mail configurado (RESEND_API_KEY ou SMTP_*)."
      )
    }
  }

  return { ok: errors.length === 0, errors, warnings }
}
