import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  decryptSecret,
  encryptSecret,
  generateReferenceCode,
  hashPassword,
  sha256,
  signHmacSha256,
  verifyHmacSha256,
  verifyPassword,
} from "../lib/security/crypto"
import {
  checkRateLimit,
  clearRateLimitsForTests,
} from "../lib/security/rate-limit"
import {
  buildCsv,
  formatBRL,
  normalizePhone,
  parseBRLToCents,
  sanitizeText,
  slugify,
} from "../lib/utils/format"
import { centsToDecimal, decimalToCents } from "../lib/prisma"
import { resolveEffectivePermissions } from "../lib/services/rbac-definitions"
import { isValidOrderTransition } from "../lib/services/orders.service"
import {
  getEventsSince,
  publishRealtimeEvent,
  subscribeTenantEvents,
} from "../lib/realtime/event-bus"
import { resolveDateRange } from "../lib/services/reports.service"
import { OrderStatus } from "@prisma/client"

describe("Segurança & Criptografia", () => {
  it("gera hash scrypt único e valida senhas corretamente", () => {
    const h1 = hashPassword("Profiza@123")
    const h2 = hashPassword("Profiza@123")
    assert.notEqual(h1, h2, "Hashes com salt aleatório devem diferir")
    assert.equal(verifyPassword("Profiza@123", h1), true)
    assert.equal(verifyPassword("SenhaErrada", h1), false)
    assert.equal(verifyPassword("Profiza@123", "hash-invalido"), false)
  })

  it("criptografa e descriptografa credenciais e CPF com AES-256-GCM", () => {
    const secret = "EAAGm0PX4ZCpsBA-whatsapp-token-12345"
    const enc = encryptSecret(secret)
    assert.notEqual(enc, secret)
    assert.equal(enc.split(":").length, 3)
    assert.equal(decryptSecret(enc), secret)
  })

  it("valida assinaturas HMAC-SHA256 de webhooks e rejeita payloads adulterados", () => {
    const rawBody = JSON.stringify({ event: "payment.approved", id: "pay_123" })
    const secret = "whsec_profiza_super_secret"
    const sig = signHmacSha256(rawBody, secret)

    assert.equal(verifyHmacSha256(rawBody, secret, sig), true)
    assert.equal(verifyHmacSha256(rawBody + "tampered", secret, sig), false)
    assert.equal(verifyHmacSha256(rawBody, "wrong_secret", sig), false)
    assert.equal(verifyHmacSha256(rawBody, secret, ""), false)
  })

  it("gera códigos de referência E-Cardápio criptograficamente aleatórios e não sequenciais", () => {
    const codes = new Set<string>()
    for (let i = 0; i < 50; i++) {
      const code = generateReferenceCode("PF")
      assert.match(code, /^PF-[A-Z0-9]{6}$/)
      codes.add(code)
    }
    assert.equal(codes.size, 50)
    assert.equal(sha256("PF-8K4Q7M").length, 64)
  })

  it("aplica rate limiting e bloqueia excesso de tentativas", () => {
    clearRateLimitsForTests()
    checkRateLimit("login:test-ip", 3, 60_000)
    checkRateLimit("login:test-ip", 3, 60_000)
    checkRateLimit("login:test-ip", 3, 60_000)
    assert.throws(() => checkRateLimit("login:test-ip", 3, 60_000), {
      name: "AppError",
    })
  })
})

describe("Precisão Financeira (PostgreSQL Decimal <-> Centavos) & Formatação", () => {
  it("converte centavos e Prisma.Decimal sem erro de ponto flutuante", () => {
    const dec = centsToDecimal(4890)
    assert.equal(dec.toFixed(2), "48.90")
    assert.equal(decimalToCents(dec), 4890)

    // Classic JS float trap: 0.1 + 0.2 = 0.30000000000000004
    const total = decimalToCents("19.90") + decimalToCents("29.99") + decimalToCents("0.11")
    assert.equal(total, 5000)
    assert.equal(centsToDecimal(total).toFixed(2), "50.00")
  })

  it("formata e interpreta moeda brasileira BRL corretamente", () => {
    assert.equal(parseBRLToCents("R$ 1.284,40"), 128440)
    assert.equal(parseBRLToCents("48,90"), 4890)
    assert.equal(parseBRLToCents("-10,00"), 0)
    assert.match(formatBRL(128440), /1\.284,40/)
  })

  it("normaliza telefones brasileiros evitando duplicação de clientes", () => {
    assert.equal(normalizePhone("+55 (11) 98888-1048"), "5511988881048")
    assert.equal(normalizePhone("11988881048"), "5511988881048")
    assert.equal(normalizePhone("5511988881048"), "5511988881048")
  })

  it("sanitiza texto contra XSS básico e gera slugs válidos", () => {
    assert.equal(sanitizeText("<script>alert(1)</script>Pizza"), "scriptalert(1)/scriptPizza")
    assert.equal(slugify("Hamburgueria São João!"), "hamburgueria-sao-joao")
  })

  it("gera CSV com BOM UTF-8 e escape correto", () => {
    const csv = buildCsv(["Pedido", "Obs"], [["#PF-1", "Sem; cebola"]])
    assert.ok(csv.startsWith("\uFEFF"))
    assert.ok(csv.includes('"Sem; cebola"'))
  })
})

describe("RBAC — Controle de Acesso Baseado em Funções", () => {
  it("garante isolamento de privilégios entre funções", () => {
    const kitchenPerms = resolveEffectivePermissions("KITCHEN", false)
    assert.equal(kitchenPerms.has("kitchen:operate"), true)
    assert.equal(kitchenPerms.has("payments:refund"), false)
    assert.equal(kitchenPerms.has("superadmin:tenants"), false)

    const financePerms = resolveEffectivePermissions("FINANCE", false)
    assert.equal(financePerms.has("payments:refund"), true)
    assert.equal(financePerms.has("reports:export"), true)
    assert.equal(financePerms.has("products:delete"), false)

    const ownerPerms = resolveEffectivePermissions("OWNER", false)
    assert.equal(ownerPerms.has("admin:users"), true)
    assert.equal(ownerPerms.has("superadmin:tenants"), false)

    const superPerms = resolveEffectivePermissions("SUPER_ADMIN", true)
    assert.equal(superPerms.has("superadmin:tenants"), true)
  })

  it("aplica permissões customizadas por usuário sem permitir escalonamento para superadmin", () => {
    const perms = resolveEffectivePermissions(
      "ATTENDANT",
      false,
      ["reports:read", "superadmin:tenants"],
      ["orders:update"]
    )
    assert.equal(perms.has("reports:read"), true)
    assert.equal(perms.has("orders:update"), false)
    assert.equal(perms.has("superadmin:tenants"), false)
  })
})

describe("Máquina de Estados de Pedidos", () => {
  it("permite transições válidas do fluxo operacional", () => {
    assert.equal(isValidOrderTransition(OrderStatus.NEW, OrderStatus.CONFIRMED), true)
    assert.equal(isValidOrderTransition(OrderStatus.CONFIRMED, OrderStatus.PREPARING), true)
    assert.equal(isValidOrderTransition(OrderStatus.PREPARING, OrderStatus.READY), true)
    assert.equal(isValidOrderTransition(OrderStatus.READY, OrderStatus.OUT_FOR_DELIVERY), true)
    assert.equal(isValidOrderTransition(OrderStatus.OUT_FOR_DELIVERY, OrderStatus.COMPLETED), true)
    assert.equal(isValidOrderTransition(OrderStatus.PREPARING, OrderStatus.CANCELLED), true)
  })

  it("bloqueia saltos inválidos e exige permissão explícita para reabertura", () => {
    assert.equal(isValidOrderTransition(OrderStatus.NEW, OrderStatus.COMPLETED), false)
    assert.equal(isValidOrderTransition(OrderStatus.CANCELLED, OrderStatus.CONFIRMED, false), false)
    assert.equal(isValidOrderTransition(OrderStatus.CANCELLED, OrderStatus.CONFIRMED, true), true)
    assert.equal(isValidOrderTransition(OrderStatus.COMPLETED, OrderStatus.PREPARING, false), false)
    assert.equal(isValidOrderTransition(OrderStatus.COMPLETED, OrderStatus.PREPARING, true), true)
  })
})

describe("Realtime EventBus — Isolamento Multi-Tenant", () => {
  it("isola eventos em tempo real estritamente por tenantId", () => {
    const receivedA: string[] = []
    const receivedB: string[] = []
    const unsubA = subscribeTenantEvents("tenant-a", (e) => receivedA.push(e.type))
    const unsubB = subscribeTenantEvents("tenant-b", (e) => receivedB.push(e.type))

    const ev = publishRealtimeEvent("tenant-a", "order.created", { code: "#PF-2001" })
    assert.deepEqual(receivedA, ["order.created"])
    assert.deepEqual(receivedB, [])

    const ev2 = publishRealtimeEvent("tenant-a", "kitchen.updated", { code: "#PF-2001" })
    const replayA = getEventsSince("tenant-a", ev.id)
    const replayB = getEventsSince("tenant-b", ev.id)
    assert.equal(replayA.length, 1)
    assert.equal(replayA[0].id, ev2.id)
    assert.equal(replayB.length, 0)

    unsubA()
    unsubB()
  })
})

describe("Relatórios & Infraestrutura PostgreSQL/Prisma", () => {
  it("calcula períodos e janelas anteriores corretamente", () => {
    const r7 = resolveDateRange("7d")
    assert.ok(r7.to > r7.from)
    assert.ok(r7.prevTo < r7.from)
    assert.equal(r7.label, "Últimos 7 dias")
  })

  it("possui schema Prisma configurado obrigatoriamente para PostgreSQL e migrations versionadas", () => {
    const schema = fs.readFileSync(
      path.resolve(process.cwd(), "prisma/schema.prisma"),
      "utf8"
    )
    assert.ok(schema.includes('provider  = "postgresql"'))
    assert.ok(schema.includes('url       = env("DATABASE_URL")'))
    assert.ok(schema.includes('directUrl = env("DIRECT_URL")'))
    assert.ok(schema.includes("@db.Decimal(12, 2)"))

    const lock = fs.readFileSync(
      path.resolve(process.cwd(), "prisma/migrations/migration_lock.toml"),
      "utf8"
    )
    assert.ok(lock.includes('provider = "postgresql"'))

    const initSql = fs.readFileSync(
      path.resolve(process.cwd(), "prisma/migrations/20261201000000_init/migration.sql"),
      "utf8"
    )
    assert.ok(initSql.includes('CREATE TABLE "tenants"'))
    assert.ok(initSql.includes('CREATE TABLE "orders"'))
    assert.ok(initSql.includes('CREATE TABLE "payments"'))
    assert.ok(initSql.includes('CREATE TABLE "cart_handoffs"'))
  })
})
