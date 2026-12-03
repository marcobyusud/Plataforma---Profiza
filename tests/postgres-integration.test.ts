import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { checkDatabaseConnection, prisma } from "../lib/prisma"
import { runSeed } from "../prisma/seed"
import {
  loginUser,
  registerUser,
  requestPasswordReset,
  resetPassword,
} from "../lib/services/auth.service"
import { createProduct, listProducts } from "../lib/services/catalog.service"
import { createCustomer, anonymizeCustomerLgpd } from "../lib/services/customers.service"
import {
  createOrder,
  getKitchenQueue,
  listOrders,
  transitionOrderStatus,
} from "../lib/services/orders.service"
import {
  addItemToCart,
  createCartHandoff,
  createOrGetPublicCart,
  getPublicMenuBySlug,
} from "../lib/services/menu.service"
import { processInboundWhatsAppEvent } from "../lib/services/whatsapp.service"
import {
  confirmManualPayment,
  createCharge,
  refundPayment,
} from "../lib/services/payments.service"
import { getAnalyticsReport } from "../lib/services/reports.service"
import { resolveActorFromToken } from "../lib/auth/session"
import { OrderStatus, PaymentMethod, PaymentProvider } from "@prisma/client"

let pgAvailable = false

before(async () => {
  const health = await checkDatabaseConnection()
  pgAvailable = health.ok
  if (pgAvailable) {
    await runSeed(prisma)
  }
})

after(async () => {
  await prisma.$disconnect().catch(() => undefined)
})

describe("Integração End-to-End PostgreSQL + Prisma (14 fluxos críticos)", () => {
  it("executa o fluxo completo multi-tenant no PostgreSQL quando o servidor está acessível", async (t) => {
    if (!pgAvailable) {
      t.skip(
        "PostgreSQL não está em execução neste ambiente (configure DATABASE_URL e rode docker compose up -d para executar os testes de integração)."
      )
      return
    }

    // 1. Auth: Login & Register & Password Reset
    const uniqueEmail = `qa_${Date.now()}@profiza.test`
    const reg = await registerUser({
      name: "QA Owner",
      email: uniqueEmail,
      password: "Password@123",
      companyName: `Restaurante QA ${Date.now()}`,
      ipAddress: "127.0.0.1",
    })
    assert.ok(reg.rawToken)

    const forgot = await requestPasswordReset(uniqueEmail, "127.0.0.1")
    if (forgot.devToken) {
      await resetPassword({ token: forgot.devToken, newPassword: "NewPassword@456" })
      const relogin = await loginUser({
        email: uniqueEmail,
        password: "NewPassword@456",
        ipAddress: "127.0.0.1",
      })
      assert.ok(relogin.rawToken)
    }

    // Login as seeded Tenant 1 & Tenant 2 owners to verify multi-tenant isolation
    const loginT1 = await loginUser({
      email: "proprietario@urbantable.com.br",
      password: "Profiza@123",
    })
    const loginT2 = await loginUser({
      email: "beatriz@bistropaulista.com.br",
      password: "Profiza@123",
    })
    const actor1 = await resolveActorFromToken(loginT1.rawToken)
    const actor2 = await resolveActorFromToken(loginT2.rawToken)
    assert.ok(actor1 && actor2)
    assert.notEqual(actor1.tenantId, actor2.tenantId)

    // 2. Product creation + Stock tracking
    const prod = await createProduct(actor1, {
      name: `Hambúrguer QA ${Date.now()}`,
      priceCents: 3500,
      stockQty: 5,
      minStockQty: 2,
      trackStock: true,
    })

    // Tenant 2 MUST NOT see Tenant 1's product!
    const t2Products = await listProducts(actor2.tenantId, { search: prod.name })
    assert.equal(t2Products.items.length, 0, "Isolamento multi-tenant violado em produtos")

    // 3. Customer creation + LGPD anonymization
    const cust = await createCustomer(actor1, {
      name: "Cliente Teste LGPD",
      phone: `+55 11 9${Math.floor(10000000 + Math.random() * 89999999)}`,
      email: `cliente_${Date.now()}@test.com`,
    })

    // 4. Order creation (atomic stock decrement 5 -> 3) + Status transitions + Kitchen KDS
    const { order } = await createOrder(actor1, {
      customerId: cust.id,
      customerName: cust.name,
      paymentMethod: PaymentMethod.PIX,
      items: [{ productId: prod.id, quantity: 2 }],
    })
    assert.equal(order.subtotalCents, 7000)

    const updatedProd = await prisma.product.findUnique({ where: { id: prod.id } })
    assert.equal(updatedProd?.stockQty, 3)

    // Tenant 2 MUST NOT see Tenant 1's order!
    const t2Orders = await listOrders(actor2.tenantId, { search: order.code })
    assert.equal(t2Orders.items.length, 0, "Isolamento multi-tenant violado em pedidos")

    // Transition -> CONFIRMED -> PREPARING -> READY
    await transitionOrderStatus(actor1, order.id, { toStatus: OrderStatus.CONFIRMED })
    await transitionOrderStatus(actor1, order.id, { toStatus: OrderStatus.PREPARING })
    const kds = await getKitchenQueue(actor1.tenantId)
    assert.ok(kds.active.some((o) => o.id === order.id))

    // 5. Payments creation + confirmation + refund
    const { payment } = await createCharge(actor1, {
      orderId: order.id,
      method: PaymentMethod.CASH,
      provider: PaymentProvider.MANUAL,
    })
    await confirmManualPayment(actor1, payment.id)
    await refundPayment(actor1, payment.id, { reason: "Teste automatizado de estorno" })

    // 6. E-Cardápio -> Cart -> Handoff -> WhatsApp Chatbot -> Explicit Confirm (Idempotent)
    const pubMenu = await getPublicMenuBySlug("urban-table")
    assert.equal(pubMenu.available, true)
    const cart = await createOrGetPublicCart({
      menuSlug: "urban-table",
      sessionId: `qa_sess_${Date.now()}`,
    })
    await addItemToCart(cart.id, { productId: prod.id, quantity: 1 })
    const handoff = await createCartHandoff(cart.id)
    assert.match(handoff.referenceCode, /^PF-[A-Z0-9]{6}$/)

    const qaPhone = "+55 11 98111-2233"
    const inbound1 = await processInboundWhatsAppEvent({
      tenantId: actor1.tenantId,
      externalMessageId: `qa_msg_ref_${Date.now()}`,
      fromPhone: qaPhone,
      contactName: "Consumidor E-Cardápio",
      text: `Olá! Referência: ${handoff.referenceCode}`,
    })
    assert.ok(inbound1.botReplies[0].includes("Podemos confirmar seu pedido"))

    const inboundConfirm = await processInboundWhatsAppEvent({
      tenantId: actor1.tenantId,
      externalMessageId: `qa_msg_conf_${Date.now()}`,
      fromPhone: qaPhone,
      contactName: "Consumidor E-Cardápio",
      text: "Sim",
    })
    assert.ok(inboundConfirm.confirmedOrder?.code)

    // 7. Reports real data
    const report = await getAnalyticsReport(actor1.tenantId, { preset: "today" })
    assert.ok(report.kpis.ordersCount >= 1)

    // 8. LGPD anonymize cleanup
    await anonymizeCustomerLgpd(actor1, cust.id, "Teste QA")
    const anonCust = await prisma.customer.findUnique({ where: { id: cust.id } })
    assert.ok(anonCust?.anonymizedAt)
    assert.equal(anonCust?.email, null)
  })
})
