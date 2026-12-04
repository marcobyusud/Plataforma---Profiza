import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  getAppUrl,
  getEncryptionKeyBytes,
  isPlaceholderSecret,
  validateRuntimeEnv,
} from "../lib/env"
import { timingSafeStringEqual } from "../lib/security/crypto"
import {
  buildCsv,
  escapeHtml,
  parseBRLStrict,
} from "../lib/utils/format"
import { getDefaultHomeRoute } from "../lib/auth/session"
import { resolveEffectivePermissions } from "../lib/services/rbac-definitions"
import {
  getEventsSince,
  publishRealtimeEvent,
} from "../lib/realtime/event-bus"
import sharp from "sharp"
import { compressMediaBuffer } from "../lib/storage/media-compression"
import {
  isSafeMediaUrl,
  parseDataUri,
} from "../lib/utils/media-validation"

describe("Hardening de Produção (Env, Segurança, XSS, CSV, RBAC, Supabase/Railway)", () => {
  it("detecta placeholders de segredos e valida ENCRYPTION_KEY fail-closed em produção", () => {
    assert.equal(isPlaceholderSecret(""), true)
    assert.equal(isPlaceholderSecret("change-me-in-production"), true)
    assert.equal(isPlaceholderSecret("replace-with-secret"), true)
    assert.equal(
      isPlaceholderSecret(
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      ),
      true
    )
    assert.equal(
      isPlaceholderSecret(
        "f4a9c2e8b1d07365a4f8c9e2d1b0a7c6e5f4d3c2b1a09876543210fedcba9876"
      ),
      false
    )

    const prevNodeEnv = process.env.NODE_ENV
    const prevKey = process.env.ENCRYPTION_KEY
    try {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = "production"
      process.env.ENCRYPTION_KEY =
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      assert.throws(() => getEncryptionKeyBytes(), /ENCRYPTION_KEY obrigatória/)

      const reportFail = validateRuntimeEnv()
      assert.equal(reportFail.ok, false)

      process.env.ENCRYPTION_KEY =
        "f4a9c2e8b1d07365a4f8c9e2d1b0a7c6e5f4d3c2b1a09876543210fedcba9876"
      const bytes = getEncryptionKeyBytes()
      assert.equal(bytes.length, 32)
    } finally {
      ;(process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv
      if (prevKey === undefined) delete process.env.ENCRYPTION_KEY
      else process.env.ENCRYPTION_KEY = prevKey
    }
  })

  it("resolve RAILWAY_PUBLIC_DOMAIN automaticamente quando NEXT_PUBLIC_APP_URL não está definida", () => {
    const prevApp = process.env.NEXT_PUBLIC_APP_URL
    const prevRail = process.env.RAILWAY_PUBLIC_DOMAIN
    try {
      delete process.env.NEXT_PUBLIC_APP_URL
      process.env.RAILWAY_PUBLIC_DOMAIN = "profiza-prod.up.railway.app"
      assert.equal(getAppUrl(), "https://profiza-prod.up.railway.app")

      process.env.NEXT_PUBLIC_APP_URL = "https://app.profiza.com.br/"
      assert.equal(getAppUrl(), "https://app.profiza.com.br")
    } finally {
      if (prevApp === undefined) delete process.env.NEXT_PUBLIC_APP_URL
      else process.env.NEXT_PUBLIC_APP_URL = prevApp
      if (prevRail === undefined) delete process.env.RAILWAY_PUBLIC_DOMAIN
      else process.env.RAILWAY_PUBLIC_DOMAIN = prevRail
    }
  })

  it("compara segredos em tempo constante sem vazamento por tamanho ou conteúdo", () => {
    assert.equal(timingSafeStringEqual("abc123", "abc123"), true)
    assert.equal(timingSafeStringEqual("abc123", "abc124"), false)
    assert.equal(timingSafeStringEqual("abc", "abcdef"), false)
    assert.equal(timingSafeStringEqual("", "abc"), false)
  })

  it("escapa HTML contra XSS (comandas de impressão e e-mails) e mitiga CSV Formula Injection", () => {
    const escaped = escapeHtml(`<img src=x onerror="alert('xss')">&`)
    assert.equal(
      escaped,
      "&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;"
    )

    const csv = buildCsv(
      ["Cliente", "Obs"],
      [
        ["=CMD|' /C calc'!A0", "+SUM(A1:A2)"],
        ["-1+1", "@HYPERLINK(\"http://evil\")"],
      ]
    )
    assert.ok(csv.includes("'=CMD"))
    assert.ok(csv.includes("'+SUM"))
    assert.ok(csv.includes("'-1+1"))
    assert.ok(csv.includes("'@HYPERLINK"))
  })

  it("interpreta valores monetários BRL de forma estrita", () => {
    assert.equal(parseBRLStrict("49,90"), 4990)
    assert.equal(parseBRLStrict("R$ 1.250,00"), 125000)
    assert.equal(parseBRLStrict("0,00"), 0)
    assert.equal(parseBRLStrict("abc"), null)
    assert.equal(parseBRLStrict("-15,00"), null)
  })

  it("redireciona cada perfil RBAC para sua tela inicial autorizada", () => {
    const kitchen = resolveEffectivePermissions("KITCHEN", false)
    assert.equal(getDefaultHomeRoute(kitchen, false), "/kitchen")

    const finance = resolveEffectivePermissions("FINANCE", false)
    assert.equal(getDefaultHomeRoute(finance, false), "/")

    const paymentsOnly = new Set(["payments:read"] as const)
    assert.equal(getDefaultHomeRoute(paymentsOnly, false), "/payments")

    const owner = resolveEffectivePermissions("OWNER", false)
    assert.equal(getDefaultHomeRoute(owner, false), "/")

    const empty = new Set<never>()
    assert.equal(getDefaultHomeRoute(empty, false), "/account")
  })

  it("isola buffer de replay SSE por tenant impedindo despejo cruzado", () => {
    const firstB = publishRealtimeEvent("tenant-iso-b", "order.created", { n: 1 })
    const secondB = publishRealtimeEvent("tenant-iso-b", "order.updated", { n: 2 })

    // Flood tenant A with 150 events (exceeds per-tenant 100 cap)
    for (let i = 0; i < 150; i++) {
      publishRealtimeEvent("tenant-iso-a", "kitchen.updated", { i })
    }

    const replayB = getEventsSince("tenant-iso-b", firstB.id)
    assert.equal(replayB.length, 1)
    assert.equal(replayB[0].id, secondB.id)
  })

  it("inclui migration RLS do Supabase, Dockerfile standalone e railway.json", () => {
    const rlsSql = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "prisma/migrations/20261203000000_rls_indexes_and_hardening/migration.sql"
      ),
      "utf8"
    )
    assert.ok(rlsSql.includes("ENABLE ROW LEVEL SECURITY"))
    assert.ok(rlsSql.includes("tenant_isolation_policy"))
    assert.ok(rlsSql.includes("app.current_tenant_id"))
    assert.ok(rlsSql.includes("payments_tenant_id_idempotency_key_key"))

    const dockerfile = fs.readFileSync(
      path.resolve(process.cwd(), "Dockerfile"),
      "utf8"
    )
    assert.ok(dockerfile.includes("USER nextjs"))
    assert.ok(dockerfile.includes("server.js"))

    const railwayJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "railway.json"), "utf8")
    ) as { deploy?: { healthcheckPath?: string; preDeployCommand?: string[] } }
    assert.equal(railwayJson.deploy?.healthcheckPath, "/api/health/live")
    assert.ok(
      railwayJson.deploy?.preDeployCommand?.join(" ").includes("migrate deploy")
    )

    const nextConfig = fs.readFileSync(
      path.resolve(process.cwd(), "next.config.ts"),
      "utf8"
    )
    assert.ok(nextConfig.includes('output: "standalone"'))
    assert.ok(nextConfig.includes("supabase.co"))
  })

  it("comprime imagens grandes em WebP otimizado e converte para Base64 leve", async () => {
    // Generate a 1600x1600 synthetic gradient PNG
    const width = 1600
    const height = 1600
    const raw = Buffer.alloc(width * height * 3)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 3
        raw[idx] = x % 256
        raw[idx + 1] = y % 256
        raw[idx + 2] = (x + y) % 256
      }
    }
    const pngBuffer = await sharp(raw, {
      raw: { width, height, channels: 3 },
    })
      .png({ compressionLevel: 0 })
      .toBuffer()

    const result = await compressMediaBuffer({
      buffer: pngBuffer,
      mimeType: "image/png",
      extension: ".png",
      purpose: "product",
    })

    assert.equal(result.mimeType, "image/webp")
    assert.equal(result.extension, ".webp")
    assert.ok(result.dataUri.startsWith("data:image/webp;base64,"))
    assert.ok(
      result.compressedSize < result.originalSize,
      `Esperava compressão real (${result.compressedSize} < ${result.originalSize})`
    )

    const meta = await sharp(result.buffer).metadata()
    assert.ok((meta.width ?? 0) <= 1000)
    assert.ok((meta.height ?? 0) <= 1000)

    // PDF round-trip in Base64
    const pdfBuf = Buffer.from("%PDF-1.4\n%Profiza test\n")
    const pdfRes = await compressMediaBuffer({
      buffer: pdfBuf,
      mimeType: "application/pdf",
      extension: ".pdf",
    })
    assert.ok(pdfRes.dataUri.startsWith("data:application/pdf;base64,"))
    const decoded = parseDataUri(pdfRes.dataUri)
    assert.equal(decoded?.mimeType, "application/pdf")
    assert.equal(decoded?.buffer.toString("utf8"), pdfBuf.toString("utf8"))
  })

  it("valida URLs e Data URIs Base64 bloqueando XSS (SVG/HTML/javascript)", () => {
    assert.equal(isSafeMediaUrl("data:image/webp;base64,UklGRh4AAABXRUJQ"), true)
    assert.equal(isSafeMediaUrl("data:application/pdf;base64,JVBERi0xLjQ="), true)
    assert.equal(isSafeMediaUrl("https://cdn.profiza.com.br/img.webp"), true)
    assert.equal(isSafeMediaUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), false)
    assert.equal(isSafeMediaUrl("data:text/html;base64,PHNjcmlwdD4="), false)
    assert.equal(isSafeMediaUrl("javascript:alert(1)"), false)
  })
})
