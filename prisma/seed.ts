import {
  Prisma,
  PrismaClient,
  RoleType,
  IntegrationType,
  OrderOrigin,
  OrderStatus,
  PaymentMethod,
  OrderPaymentStatus,
  PaymentStatus,
  CustomerSegment,
} from "@prisma/client"
import { hashPassword } from "../lib/security/crypto"
import { normalizePhone } from "../lib/utils/format"
import { DEFAULT_ROLE_MATRIX } from "../lib/services/rbac-definitions"
import { ensureDefaultIngredientsForTenant } from "../lib/services/ingredients.service"

const prisma = new PrismaClient()

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 3600 * 1000)
}

function daysAgo(days: number, hourOffset = 14): Date {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(hourOffset, 15, 0, 0)
  return d
}

function dec(cents: number): Prisma.Decimal {
  return new Prisma.Decimal((cents / 100).toFixed(2))
}

export async function runSeed(client: PrismaClient = prisma) {
  if (
    process.env.NODE_ENV === "production" &&
    process.env.ALLOW_PROD_SEED !== "true"
  ) {
    throw new Error(
      "Seed bloqueado em produção para evitar criação de contas demo. Para forçar intencionalmente, defina ALLOW_PROD_SEED=true."
    )
  }

  // 1. Always upsert RolePermission catalog
  for (const [role, def] of Object.entries(DEFAULT_ROLE_MATRIX)) {
    await client.rolePermission.upsert({
      where: { role: role as RoleType },
      update: {
        label: def.label,
        description: def.description,
        permissions: def.permissions,
      },
      create: {
        role: role as RoleType,
        label: def.label,
        description: def.description,
        permissions: def.permissions,
      },
    })
  }

  const existingTenants = await client.tenant.count()
  if (existingTenants > 0) {
    // Ensure existing Urban Table demo tenant has default ingredients & recipe BOM populated
    const urban = await client.tenant.findUnique({ where: { slug: "urban-table" } })
    if (urban) {
      await ensureDefaultIngredientsForTenant(client, urban.id)
    }
    console.log("Seed ignorado: banco PostgreSQL já possui tenants cadastrados.")
    return { seeded: false }
  }

  const nextMonth = new Date(Date.now() + 30 * 86400 * 1000)

  await client.$transaction(async (tx) => {
    // 2. Tenants (2 empresas para validar isolamento multi-tenant)
    const tenant1 = await tx.tenant.create({
      data: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Urban Table",
        slug: "urban-table",
        documentCnpj: "12.345.678/0001-90",
        email: "contato@urbantable.com.br",
        phone: "+55 11 99999-1000",
        plan: "PRO",
        status: "ACTIVE",
        brandColor: "#2563eb",
        settingsJson: {
          currency: "BRL",
          timezone: "America/Sao_Paulo",
          autoPrintKitchen: false,
          kdsAlertMinutes: 20,
        },
        createdAt: daysAgo(90),
      },
    })

    const tenant2 = await tx.tenant.create({
      data: {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Bistrô Paulista",
        slug: "bistro-paulista",
        documentCnpj: "98.765.432/0001-10",
        email: "contato@bistropaulista.com.br",
        phone: "+55 11 98888-2000",
        plan: "STARTER",
        status: "ACTIVE",
        brandColor: "#1d4ed8",
        settingsJson: {
          currency: "BRL",
          timezone: "America/Sao_Paulo",
        },
        createdAt: daysAgo(45),
      },
    })

    // Subscriptions
    await tx.subscription.createMany({
      data: [
        {
          tenantId: tenant1.id,
          plan: "PRO",
          status: "ACTIVE",
          price: dec(29900),
          maxStores: 5,
          maxUsers: 25,
          currentPeriodEnd: nextMonth,
        },
        {
          tenantId: tenant2.id,
          plan: "STARTER",
          status: "ACTIVE",
          price: dec(14900),
          maxStores: 1,
          maxUsers: 5,
          currentPeriodEnd: nextMonth,
        },
      ],
    })

    // Stores
    const store1 = await tx.store.create({
      data: {
        id: "11111111-1111-4111-8111-111111111101",
        tenantId: tenant1.id,
        name: "Urban Table — Jardins",
        slug: "urban-table-jardins",
        phone: "+55 11 3044-1000",
        whatsappNumber: "5511999991000",
        email: "jardins@urbantable.com.br",
        addressJson: {
          street: "Rua Oscar Freire",
          number: "842",
          neighborhood: "Jardins",
          city: "São Paulo",
          state: "SP",
          zipCode: "01426-000",
        },
        openingHoursJson: {
          mon: "11:00-23:00",
          tue: "11:00-23:00",
          wed: "11:00-23:00",
          thu: "11:00-23:30",
          fri: "11:00-00:00",
          sat: "11:00-00:00",
          sun: "12:00-22:30",
        },
        deliveryFee: dec(890),
        minOrderAmount: dec(2000),
      },
    })

    await tx.store.create({
      data: {
        id: "11111111-1111-4111-8111-111111111102",
        tenantId: tenant1.id,
        name: "Urban Table — Pinheiros",
        slug: "urban-table-pinheiros",
        phone: "+55 11 3044-2000",
        whatsappNumber: "5511999991001",
        email: "pinheiros@urbantable.com.br",
        addressJson: {
          street: "Rua dos Pinheiros",
          number: "510",
          neighborhood: "Pinheiros",
          city: "São Paulo",
          state: "SP",
          zipCode: "05422-001",
        },
        deliveryFee: dec(790),
        minOrderAmount: dec(2000),
      },
    })

    const store2 = await tx.store.create({
      data: {
        id: "22222222-2222-4222-8222-222222222201",
        tenantId: tenant2.id,
        name: "Bistrô Paulista — Paulista",
        slug: "bistro-paulista",
        phone: "+55 11 3255-8000",
        whatsappNumber: "5511988882000",
        email: "contato@bistropaulista.com.br",
        addressJson: {
          street: "Av. Paulista",
          number: "1578",
          neighborhood: "Bela Vista",
          city: "São Paulo",
          state: "SP",
          zipCode: "01310-200",
        },
        deliveryFee: dec(990),
        minOrderAmount: dec(2500),
      },
    })

    // 3. Users & Memberships (Senha padrão dev: Profiza@123)
    const defaultPwdHash = hashPassword("Profiza@123")
    const usersSeed = [
      { id: "33333333-3333-4333-8333-333333333301", name: "Marcos Costa", email: "admin@profiza.com.br", phone: "+55 11 99100-0001", isSuperAdmin: true, tenantId: tenant1.id, storeId: store1.id, role: RoleType.SUPER_ADMIN },
      { id: "33333333-3333-4333-8333-333333333302", name: "Fernanda Lima", email: "proprietario@urbantable.com.br", phone: "+55 11 99100-0002", isSuperAdmin: false, tenantId: tenant1.id, storeId: store1.id, role: RoleType.OWNER },
      { id: "33333333-3333-4333-8333-333333333303", name: "Rafael Nogueira", email: "gerente@urbantable.com.br", phone: "+55 11 99100-0003", isSuperAdmin: false, tenantId: tenant1.id, storeId: store1.id, role: RoleType.MANAGER },
      { id: "33333333-3333-4333-8333-333333333304", name: "Bruno Chef", email: "cozinha@urbantable.com.br", phone: "+55 11 99100-0004", isSuperAdmin: false, tenantId: tenant1.id, storeId: store1.id, role: RoleType.KITCHEN },
      { id: "33333333-3333-4333-8333-333333333305", name: "Juliana Alves", email: "atendente@urbantable.com.br", phone: "+55 11 99100-0005", isSuperAdmin: false, tenantId: tenant1.id, storeId: store1.id, role: RoleType.ATTENDANT },
      { id: "33333333-3333-4333-8333-333333333306", name: "Carlos Eduardo", email: "financeiro@urbantable.com.br", phone: "+55 11 99100-0006", isSuperAdmin: false, tenantId: tenant1.id, storeId: store1.id, role: RoleType.FINANCE },
      { id: "33333333-3333-4333-8333-333333333307", name: "Beatriz Ferreira", email: "beatriz@bistropaulista.com.br", phone: "+55 11 99200-0001", isSuperAdmin: false, tenantId: tenant2.id, storeId: store2.id, role: RoleType.OWNER },
    ]

    for (const u of usersSeed) {
      await tx.user.create({
        data: {
          id: u.id,
          name: u.name,
          email: u.email,
          passwordHash: defaultPwdHash,
          phone: u.phone,
          emailVerifiedAt: daysAgo(60),
          isSuperAdmin: u.isSuperAdmin,
          status: "ACTIVE",
        },
      })
      await tx.tenantMember.create({
        data: {
          tenantId: u.tenantId,
          storeId: u.storeId,
          userId: u.id,
          role: u.role,
          active: true,
        },
      })
    }

    await tx.tenantMember.create({
      data: {
        tenantId: tenant2.id,
        storeId: store2.id,
        userId: usersSeed[0].id,
        role: RoleType.SUPER_ADMIN,
        active: true,
      },
    })

    // 4. Categories, Products, Variants, Modifiers & Combos
    const catPizzas = await tx.category.create({ data: { tenantId: tenant1.id, storeId: store1.id, name: "Pizzas Artesanais", description: "Fermentação natural 48h em forno a lenha", displayOrder: 1 } })
    const catLanches = await tx.category.create({ data: { tenantId: tenant1.id, storeId: store1.id, name: "Hambúrgueres", description: "Blend angus 180g na brasa com pão brioche", displayOrder: 2 } })
    const catSaladas = await tx.category.create({ data: { tenantId: tenant1.id, storeId: store1.id, name: "Saladas & Bowls", description: "Ingredientes orgânicos frescos do dia", displayOrder: 3 } })
    const catSobremesas = await tx.category.create({ data: { tenantId: tenant1.id, storeId: store1.id, name: "Sobremesas", description: "Confeitaria artesanal preparada na casa", displayOrder: 4 } })
    const catBebidas = await tx.category.create({ data: { tenantId: tenant1.id, storeId: store1.id, name: "Bebidas", description: "Sucos naturais, refrigerantes e sodas artesanais", displayOrder: 5 } })

    const catBistro = await tx.category.create({ data: { tenantId: tenant2.id, storeId: store2.id, name: "Pratos Executivos", description: "Culinária contemporânea", displayOrder: 1 } })
    await tx.product.create({
      data: {
        tenantId: tenant2.id,
        storeId: store2.id,
        categoryId: catBistro.id,
        name: "Risoto de Cogumelos",
        description: "Arroz arbóreo com funghi secchi e parmesão",
        sku: "BP-001",
        emoji: "🍄",
        price: dec(6290),
        stockQty: 20,
        minStockQty: 5,
        featured: true,
        prepTimeMinutes: 20,
      },
    })

    const pMargherita = await tx.product.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, categoryId: catPizzas.id,
        name: "Pizza Margherita Especial",
        description: "Molho de tomate San Marzano, mozzarella de búfala, manjericão fresco e azeite extravirgem.",
        sku: "UT-PIZ-01", emoji: "🍕", price: dec(5490), promoPrice: dec(4890),
        stockQty: 28, minStockQty: 6, featured: true, prepTimeMinutes: 18, displayOrder: 1,
      },
    })
    const pPepperoni = await tx.product.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, categoryId: catPizzas.id,
        name: "Pizza Pepperoni Crocante",
        description: "Pepperoni artesanal, mozzarella derretida, mel picante e orégano fresco.",
        sku: "UT-PIZ-02", emoji: "🍕", price: dec(6290),
        stockQty: 22, minStockQty: 5, featured: true, prepTimeMinutes: 18, displayOrder: 2,
      },
    })
    const pBurger = await tx.product.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, categoryId: catLanches.id,
        name: "Hambúrguer Clássico Angus",
        description: "Blend 180g, queijo cheddar inglês, cebola caramelizada, picles e maionese da casa no brioche.",
        sku: "UT-BUR-01", emoji: "🍔", price: dec(3690),
        stockQty: 34, minStockQty: 8, featured: true, prepTimeMinutes: 14, displayOrder: 3,
      },
    })
    const pXBacon = await tx.product.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, categoryId: catLanches.id,
        name: "X-Bacon Defumado",
        description: "Blend 180g, bacon artesanal defumado, queijo prato duplo, alface americana e molho barbecue.",
        sku: "UT-BUR-02", emoji: "🥓", price: dec(4190), promoPrice: dec(3890),
        stockQty: 19, minStockQty: 6, featured: true, prepTimeMinutes: 15, displayOrder: 4,
      },
    })
    const pCaesar = await tx.product.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, categoryId: catSaladas.id,
        name: "Salada Caesar com Frango",
        description: "Alface romana, peito de frango grelhado, croutons de fermentação natural e molho caesar.",
        sku: "UT-SAL-01", emoji: "🥗", price: dec(3480),
        stockQty: 16, minStockQty: 5, prepTimeMinutes: 10, displayOrder: 5,
      },
    })
    const pBolo = await tx.product.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, categoryId: catSobremesas.id,
        name: "Bolo de Chocolate Belga",
        description: "Fatia generosa com ganache de chocolate 70% e calda quente.",
        sku: "UT-SOB-01", emoji: "🍰", price: dec(2450),
        stockQty: 4, minStockQty: 6, featured: true, prepTimeMinutes: 5, displayOrder: 6,
      },
    })
    await tx.product.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, categoryId: catSobremesas.id,
        name: "Tiramisu Tradicional",
        description: "Mascarpone italiano, biscoito champagne embebido em espresso e cacau em pó.",
        sku: "UT-SOB-02", emoji: "☕", price: dec(2690),
        stockQty: 0, minStockQty: 5, available: false, prepTimeMinutes: 5, displayOrder: 7,
      },
    })
    const pLimonada = await tx.product.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, categoryId: catBebidas.id,
        name: "Limonada Siciliana Natural",
        description: "Limão siciliano espremido na hora com hortelã e gelo (400ml).",
        sku: "UT-BEB-01", emoji: "🍋", price: dec(1350),
        stockQty: 45, minStockQty: 10, prepTimeMinutes: 3, displayOrder: 8,
      },
    })
    const pRefri = await tx.product.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, categoryId: catBebidas.id,
        name: "Refrigerante Lata 350ml",
        description: "Coca-Cola, Coca Zero ou Guaraná Antarctica bem gelado.",
        sku: "UT-BEB-02", emoji: "🥤", price: dec(850),
        stockQty: 60, minStockQty: 12, prepTimeMinutes: 2, displayOrder: 9,
      },
    })

    // Variants
    await tx.productVariant.createMany({
      data: [
        { tenantId: tenant1.id, productId: pMargherita.id, groupName: "Tamanho", name: "Média (6 fatias)", priceDelta: dec(0), displayOrder: 1 },
        { tenantId: tenant1.id, productId: pMargherita.id, groupName: "Tamanho", name: "Grande (8 fatias)", priceDelta: dec(1400), displayOrder: 2 },
        { tenantId: tenant1.id, productId: pPepperoni.id, groupName: "Tamanho", name: "Média (6 fatias)", priceDelta: dec(0), displayOrder: 1 },
        { tenantId: tenant1.id, productId: pPepperoni.id, groupName: "Tamanho", name: "Grande (8 fatias)", priceDelta: dec(1500), displayOrder: 2 },
        { tenantId: tenant1.id, productId: pBurger.id, groupName: "Ponto da carne", name: "Ao ponto", priceDelta: dec(0), displayOrder: 1 },
        { tenantId: tenant1.id, productId: pBurger.id, groupName: "Ponto da carne", name: "Mal passado", priceDelta: dec(0), displayOrder: 2 },
        { tenantId: tenant1.id, productId: pBurger.id, groupName: "Ponto da carne", name: "Bem passado", priceDelta: dec(0), displayOrder: 3 },
      ],
    })

    // Modifier groups & modifiers
    const mgBurger = await tx.modifierGroup.create({
      data: {
        tenantId: tenant1.id,
        name: "Adicionais do hambúrguer",
        description: "Personalize seu lanche com ingredientes extras",
        minSelection: 0,
        maxSelection: 4,
        required: false,
        displayOrder: 1,
        modifiers: {
          create: [
            { tenantId: tenant1.id, name: "Bacon extra crocante", priceDelta: dec(650), displayOrder: 1 },
            { tenantId: tenant1.id, name: "Queijo cheddar extra", priceDelta: dec(450), displayOrder: 2 },
            { tenantId: tenant1.id, name: "Ovo caipira", priceDelta: dec(350), displayOrder: 3 },
            { tenantId: tenant1.id, name: "Maionese trufada", priceDelta: dec(400), displayOrder: 4 },
          ],
        },
      },
    })

    const mgPizza = await tx.modifierGroup.create({
      data: {
        tenantId: tenant1.id,
        name: "Escolha a borda",
        description: "Selecione o estilo da borda da pizza",
        minSelection: 1,
        maxSelection: 1,
        required: true,
        displayOrder: 1,
        modifiers: {
          create: [
            { tenantId: tenant1.id, name: "Borda tradicional", priceDelta: dec(0), displayOrder: 1 },
            { tenantId: tenant1.id, name: "Borda recheada de Catupiry", priceDelta: dec(1100), displayOrder: 2 },
            { tenantId: tenant1.id, name: "Borda recheada de Cheddar", priceDelta: dec(1000), displayOrder: 3 },
          ],
        },
      },
    })

    await tx.productModifierGroup.createMany({
      data: [
        { tenantId: tenant1.id, productId: pBurger.id, modifierGroupId: mgBurger.id, displayOrder: 1 },
        { tenantId: tenant1.id, productId: pXBacon.id, modifierGroupId: mgBurger.id, displayOrder: 1 },
        { tenantId: tenant1.id, productId: pMargherita.id, modifierGroupId: mgPizza.id, displayOrder: 1 },
        { tenantId: tenant1.id, productId: pPepperoni.id, modifierGroupId: mgPizza.id, displayOrder: 1 },
      ],
    })

    // Combo
    await tx.combo.create({
      data: {
        tenantId: tenant1.id,
        storeId: store1.id,
        categoryId: catLanches.id,
        name: "Combo Duplo Urban",
        description: "2 Hambúrgueres Clássicos Angus + 2 Refrigerantes Lata com preço especial",
        price: dec(7990),
        items: {
          create: [
            { productId: pBurger.id, quantity: 2 },
            { productId: pRefri.id, quantity: 2 },
          ],
        },
      },
    })

    // 5. E-Cardápio Settings
    await tx.menuSettings.create({
      data: {
        tenantId: tenant1.id,
        storeId: store1.id,
        slug: "urban-table",
        title: "Urban Table — Cozinha Artesanal",
        description: "Pizzas de fermentação natural, burgers angus na brasa e sobremesas artesanais.",
        bannerText: "Entrega rápida nos Jardins e Pinheiros · Peça pelo WhatsApp",
        accentColor: "#2563eb",
        publicationStatus: "PUBLISHED",
        openingHoursText: "Seg a Dom · 11h às 23h",
        whatsappPhone: "5511999991000",
        showCategories: true,
      },
    })

    await tx.menuSettings.create({
      data: {
        tenantId: tenant2.id,
        storeId: store2.id,
        slug: "bistro-paulista",
        title: "Bistrô Paulista",
        description: "Pratos executivos e culinária contemporânea na Av. Paulista.",
        accentColor: "#1d4ed8",
        publicationStatus: "PUBLISHED",
        openingHoursText: "Seg a Dom · 11h às 22h",
        whatsappPhone: "5511988882000",
        showCategories: true,
      },
    })

    // 6. Customers & Addresses
    const custSofia = await tx.customer.create({
      data: {
        tenantId: tenant1.id, name: "Sofia Mendes", phone: "+55 11 98888-1048", phoneNormalized: normalizePhone("+55 11 98888-1048"),
        email: "sofia.mendes@email.com", segment: CustomerSegment.VIP, tags: ["VIP", "Recorrente", "WhatsApp"],
        notes: "Prefere molho à parte e talheres extras.", lgpdConsentAt: daysAgo(30),
        addresses: { create: { tenantId: tenant1.id, label: "Casa", street: "Alameda Lorena", number: "1120", complement: "Apto 82", neighborhood: "Jardins", city: "São Paulo", state: "SP", zipCode: "01424-001", isDefault: true } },
      },
    })
    const custLucas = await tx.customer.create({
      data: {
        tenantId: tenant1.id, name: "Lucas Almeida", phone: "+55 11 97777-2041", phoneNormalized: normalizePhone("+55 11 97777-2041"),
        email: "lucas.almeida@email.com", segment: CustomerSegment.ACTIVE, tags: ["Recorrente"],
        notes: "Tocar interfone 41.", lgpdConsentAt: daysAgo(25),
        addresses: { create: { tenantId: tenant1.id, label: "Apartamento", street: "Rua Haddock Lobo", number: "595", complement: "Apto 41", neighborhood: "Cerqueira César", city: "São Paulo", state: "SP", zipCode: "01414-001", isDefault: true } },
      },
    })
    const custCamila = await tx.customer.create({
      data: {
        tenantId: tenant1.id, name: "Camila Rocha", phone: "+55 11 96666-3902", phoneNormalized: normalizePhone("+55 11 96666-3902"),
        email: "camila.rocha@email.com", segment: CustomerSegment.VIP, tags: ["VIP", "E-Cardápio"],
        notes: "Sem cebola nos burgers.", lgpdConsentAt: daysAgo(28),
        addresses: { create: { tenantId: tenant1.id, label: "Casa", street: "Rua dos Pinheiros", number: "920", complement: "Casa 2", neighborhood: "Pinheiros", city: "São Paulo", state: "SP", zipCode: "05422-001", isDefault: true } },
      },
    })
    const custPedro = await tx.customer.create({
      data: {
        tenantId: tenant1.id, name: "Pedro Santos", phone: "+55 11 95555-1284", phoneNormalized: normalizePhone("+55 11 95555-1284"),
        email: "pedro.santos@email.com", segment: CustomerSegment.ACTIVE, tags: ["Almoço"],
        notes: "Entrega na portaria comercial.", lgpdConsentAt: daysAgo(15),
        addresses: { create: { tenantId: tenant1.id, label: "Trabalho", street: "Av. Brigadeiro Faria Lima", number: "2277", complement: "Cj 1402", neighborhood: "Jardim Paulistano", city: "São Paulo", state: "SP", zipCode: "01452-000", isDefault: true } },
      },
    })
    const custAna = await tx.customer.create({
      data: {
        tenantId: tenant1.id, name: "Ana Oliveira", phone: "+55 11 94444-5510", phoneNormalized: normalizePhone("+55 11 94444-5510"),
        email: "ana.oliveira@email.com", segment: CustomerSegment.NEW, tags: ["WhatsApp"],
        notes: "Primeira compra via WhatsApp.", lgpdConsentAt: daysAgo(3),
        addresses: { create: { tenantId: tenant1.id, label: "Casa", street: "Rua Artur de Azevedo", number: "412", complement: "Apto 15", neighborhood: "Pinheiros", city: "São Paulo", state: "SP", zipCode: "05404-001", isDefault: true } },
      },
    })

    const custBistro = await tx.customer.create({
      data: {
        tenantId: tenant2.id, name: "João da Silva", phone: "+55 11 93333-7788", phoneNormalized: "5511933337788",
        email: "joao@bistro.com", segment: CustomerSegment.ACTIVE,
      },
    })

    // 7. WhatsApp Templates, Conversations, Messages & Integrations
    await tx.whatsAppTemplate.createMany({
      data: [
        { tenantId: tenant1.id, name: "boas_vindas_cardapio", category: "MARKETING", bodyText: "Olá {{1}}! Confira nosso E-Cardápio digital e monte seu pedido em segundos: {{2}}" },
        { tenantId: tenant1.id, name: "confirmacao_pedido", category: "UTILITY", bodyText: "Pedido {{1}} confirmado! Total: {{2}}. Previsão de preparo: {{3}} minutos." },
        { tenantId: tenant1.id, name: "pedido_saiu_entrega", category: "UTILITY", bodyText: "Boa notícia, {{1}}! Seu pedido {{2}} acabou de sair para entrega." },
      ],
    })

    for (const type of [IntegrationType.WHATSAPP_CLOUD, IntegrationType.MERCADO_PAGO, IntegrationType.PAGARME]) {
      await tx.integration.create({
        data: { tenantId: tenant1.id, storeId: store1.id, type, status: "NOT_CONFIGURED", publicConfigJson: {} },
      })
    }

    const windowOpen = new Date(Date.now() + 20 * 3600 * 1000)
    const convSofia = await tx.whatsAppConversation.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, customerId: custSofia.id,
        waContactId: "5511988881048", phone: "5511988881048", customerName: "Sofia Mendes",
        unreadCount: 2, lastMessagePreview: "Perfeito, muito obrigada!", lastMessageAt: hoursAgo(0.2),
        serviceWindowExpiresAt: windowOpen,
        messages: {
          create: [
            { tenantId: tenant1.id, direction: "INBOUND", content: "Olá! Acabei de receber meu pedido. Posso adicionar uma sobremesa?", deliveryStatus: "READ", createdAt: hoursAgo(0.6) },
            { tenantId: tenant1.id, direction: "OUTBOUND", content: "Olá, Sofia! Claro. Qual sobremesa você gostaria?", deliveryStatus: "READ", createdAt: hoursAgo(0.5) },
            { tenantId: tenant1.id, direction: "INBOUND", content: "O bolo de chocolate belga, por favor! Pode mandar talheres extras?", deliveryStatus: "READ", createdAt: hoursAgo(0.4) },
            { tenantId: tenant1.id, direction: "OUTBOUND", content: "Pronto! Adicionei 1x Bolo de Chocolate Belga e 2 jogos extras de talheres.", deliveryStatus: "READ", createdAt: hoursAgo(0.3) },
            { tenantId: tenant1.id, direction: "INBOUND", content: "Perfeito, muito obrigada!", deliveryStatus: "READ", createdAt: hoursAgo(0.2) },
          ],
        },
      },
    })

    const convLucas = await tx.whatsAppConversation.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, customerId: custLucas.id,
        waContactId: "5511977772041", phone: "5511977772041", customerName: "Lucas Almeida",
        unreadCount: 1, lastMessagePreview: "Posso alterar o endereço da entrega?", lastMessageAt: hoursAgo(1.5),
        serviceWindowExpiresAt: windowOpen,
        messages: {
          create: [
            { tenantId: tenant1.id, direction: "INBOUND", content: "Oi, fiz o pedido #PF-1047. Posso alterar o endereço da entrega?", deliveryStatus: "DELIVERED", createdAt: hoursAgo(1.5) },
          ],
        },
      },
    })

    const convCamila = await tx.whatsAppConversation.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, customerId: custCamila.id,
        waContactId: "5511966663902", phone: "5511966663902", customerName: "Camila Rocha",
        unreadCount: 0, lastMessagePreview: "Pedido #PF-1046 confirmado com sucesso!", lastMessageAt: hoursAgo(3),
        serviceWindowExpiresAt: windowOpen,
        messages: {
          create: [
            { tenantId: tenant1.id, direction: "INBOUND", content: "Olá! Quero finalizar meu pedido pelo Profiza. Referência: PF-DEMO01.", deliveryStatus: "READ", createdAt: hoursAgo(3.2) },
            { tenantId: tenant1.id, direction: "OUTBOUND", content: "Pedido #PF-1046 confirmado com sucesso! 🎉 Agora vamos preparar com todo carinho.", deliveryStatus: "READ", createdAt: hoursAgo(3) },
          ],
        },
      },
    })

    const convAna = await tx.whatsAppConversation.create({
      data: {
        tenantId: tenant1.id, storeId: store1.id, customerId: custAna.id,
        waContactId: "5511944445510", phone: "5511944445510", customerName: "Ana Oliveira",
        unreadCount: 1, lastMessagePreview: "Vocês entregam em Pinheiros? Pode mandar o cardápio?", lastMessageAt: hoursAgo(0.5),
        serviceWindowExpiresAt: windowOpen,
        messages: {
          create: [
            { tenantId: tenant1.id, direction: "INBOUND", content: "Vocês entregam em Pinheiros? Pode mandar o cardápio?", deliveryStatus: "DELIVERED", createdAt: hoursAgo(0.5) },
          ],
        },
      },
    })

    // 8. Orders & Payments
    const ordersSeed = [
      {
        num: 1041, customer: custPedro, origin: OrderOrigin.DIGITAL_MENU, status: OrderStatus.COMPLETED,
        payMethod: PaymentMethod.PIX, payStatus: OrderPaymentStatus.PAID, fee: 890, disc: 0, at: daysAgo(6, 12),
        items: [{ prod: pMargherita, qty: 1, unit: 4890 }, { prod: pLimonada, qty: 2, unit: 1350 }],
      },
      {
        num: 1042, customer: custCamila, origin: OrderOrigin.WHATSAPP, status: OrderStatus.COMPLETED,
        payMethod: PaymentMethod.CREDIT_CARD, payStatus: OrderPaymentStatus.PAID, fee: 890, disc: 500, at: daysAgo(5, 19),
        items: [{ prod: pPepperoni, qty: 2, unit: 6290 }, { prod: pBolo, qty: 1, unit: 2450 }],
      },
      {
        num: 1043, customer: custSofia, origin: OrderOrigin.DIGITAL_MENU, status: OrderStatus.COMPLETED,
        payMethod: PaymentMethod.PIX, payStatus: OrderPaymentStatus.PAID, fee: 890, disc: 0, at: daysAgo(4, 20),
        items: [{ prod: pXBacon, qty: 2, unit: 3890 }, { prod: pRefri, qty: 2, unit: 850 }],
      },
      {
        num: 1044, customer: custLucas, origin: OrderOrigin.POS, status: OrderStatus.COMPLETED,
        payMethod: PaymentMethod.DEBIT_CARD, payStatus: OrderPaymentStatus.PAID, fee: 0, disc: 0, at: daysAgo(3, 13),
        items: [{ prod: pCaesar, qty: 2, unit: 3480 }, { prod: pLimonada, qty: 2, unit: 1350 }],
      },
      {
        num: 1045, customer: custPedro, origin: OrderOrigin.WEBSITE, status: OrderStatus.CANCELLED,
        payMethod: PaymentMethod.PIX, payStatus: OrderPaymentStatus.REFUNDED, fee: 890, disc: 0, at: daysAgo(2, 18),
        cancelReason: "Cliente solicitou cancelamento por mudança de plano",
        items: [{ prod: pBurger, qty: 1, unit: 3690 }],
      },
      {
        num: 1046, customer: custCamila, convId: convCamila.id, origin: OrderOrigin.DIGITAL_MENU, status: OrderStatus.OUT_FOR_DELIVERY,
        payMethod: PaymentMethod.PIX, payStatus: OrderPaymentStatus.PAID, fee: 890, disc: 0, at: hoursAgo(1.1),
        items: [{ prod: pPepperoni, qty: 1, unit: 6290 }, { prod: pCaesar, qty: 1, unit: 3480 }, { prod: pLimonada, qty: 2, unit: 1350 }],
      },
      {
        num: 1047, customer: custLucas, convId: convLucas.id, origin: OrderOrigin.WHATSAPP, status: OrderStatus.READY,
        payMethod: PaymentMethod.PIX, payStatus: OrderPaymentStatus.PAID, fee: 890, disc: 0, at: hoursAgo(0.6),
        items: [{ prod: pBurger, qty: 2, unit: 3690 }, { prod: pRefri, qty: 2, unit: 850 }],
      },
      {
        num: 1048, customer: custSofia, convId: convSofia.id, origin: OrderOrigin.DIGITAL_MENU, status: OrderStatus.PREPARING,
        payMethod: PaymentMethod.CREDIT_CARD, payStatus: OrderPaymentStatus.PAID, fee: 890, disc: 0, at: hoursAgo(0.35),
        notes: "Incluir 2 jogos extras de talheres",
        items: [{ prod: pMargherita, qty: 1, unit: 4890 }, { prod: pBolo, qty: 1, unit: 2450 }, { prod: pLimonada, qty: 1, unit: 1350 }],
      },
      {
        num: 1049, customer: custAna, convId: convAna.id, origin: OrderOrigin.WHATSAPP, status: OrderStatus.CONFIRMED,
        payMethod: PaymentMethod.ON_DELIVERY, payStatus: OrderPaymentStatus.PENDING, fee: 890, disc: 0, at: hoursAgo(0.15),
        notes: "Sem picles no hambúrguer",
        items: [{ prod: pXBacon, qty: 2, unit: 3890 }, { prod: pLimonada, qty: 2, unit: 1350 }],
      },
      {
        num: 1050, customer: custSofia, origin: OrderOrigin.DIGITAL_MENU, status: OrderStatus.NEW,
        payMethod: PaymentMethod.PIX, payStatus: OrderPaymentStatus.PENDING, fee: 890, disc: 0, at: hoursAgo(0.05),
        notes: "Entregar na portaria",
        items: [{ prod: pMargherita, qty: 1, unit: 4890 }],
      },
    ]

    for (const o of ordersSeed) {
      const subtotalCents = o.items.reduce((acc, i) => acc + i.qty * i.unit, 0)
      const totalCents = Math.max(0, subtotalCents + o.fee - o.disc)
      const order = await tx.order.create({
        data: {
          tenantId: tenant1.id,
          storeId: store1.id,
          orderNumber: o.num,
          code: `#PF-${o.num}`,
          customerId: o.customer.id,
          customerNameSnapshot: o.customer.name,
          customerPhoneSnapshot: o.customer.phone,
          conversationId: o.convId ?? null,
          assignedUserId: usersSeed[4].id,
          origin: o.origin,
          fulfillmentType: "DELIVERY",
          deliveryAddressJson: { street: "Alameda Lorena", number: "1120", neighborhood: "Jardins", city: "São Paulo", state: "SP" },
          status: o.status,
          paymentMethod: o.payMethod,
          paymentStatus: o.payStatus,
          subtotal: dec(subtotalCents),
          deliveryFee: dec(o.fee),
          discount: dec(o.disc),
          total: dec(totalCents),
          notes: o.notes ?? null,
          cancelReason: o.cancelReason ?? null,
          confirmedAt: o.status !== OrderStatus.NEW ? o.at : null,
          kitchenStartedAt: ([OrderStatus.PREPARING, OrderStatus.READY, OrderStatus.OUT_FOR_DELIVERY, OrderStatus.COMPLETED] as OrderStatus[]).includes(o.status) ? o.at : null,
          readyAt: ([OrderStatus.READY, OrderStatus.OUT_FOR_DELIVERY, OrderStatus.COMPLETED] as OrderStatus[]).includes(o.status) ? o.at : null,
          completedAt: o.status === OrderStatus.COMPLETED ? o.at : null,
          cancelledAt: o.status === OrderStatus.CANCELLED ? o.at : null,
          createdAt: o.at,
          updatedAt: o.at,
          items: {
            create: o.items.map((item) => ({
              tenantId: tenant1.id,
              productId: item.prod.id,
              productNameSnapshot: item.prod.name,
              quantity: item.qty,
              unitPrice: dec(item.unit),
              modifiersTotal: dec(0),
              totalPrice: dec(item.qty * item.unit),
              modifiersJson: [],
            })),
          },
          statusHistory: {
            create: {
              tenantId: tenant1.id,
              fromStatus: null,
              toStatus: o.status,
              changedByUserId: usersSeed[0].id,
              changedByName: usersSeed[0].name,
              reason: "Pedido registrado",
              createdAt: o.at,
            },
          },
        },
      })

      const feeCents = o.payMethod === PaymentMethod.CREDIT_CARD ? Math.round(totalCents * 0.039) : o.payMethod === PaymentMethod.PIX ? Math.round(totalCents * 0.009) : 0
      const pStatus = o.payStatus === OrderPaymentStatus.PAID ? PaymentStatus.APPROVED : o.payStatus === OrderPaymentStatus.REFUNDED ? PaymentStatus.REFUNDED : PaymentStatus.PENDING

      const payment = await tx.payment.create({
        data: {
          tenantId: tenant1.id,
          orderId: order.id,
          customerId: o.customer.id,
          provider: "MANUAL",
          idempotencyKey: `seed_pay_${o.num}`,
          method: o.payMethod,
          status: pStatus,
          amount: dec(totalCents),
          feeAmount: dec(feeCents),
          netAmount: dec(Math.max(0, totalCents - feeCents)),
          refundedAmount: pStatus === PaymentStatus.REFUNDED ? dec(totalCents) : dec(0),
          receiptCode: `PAY-${o.num + 3770}`,
          confirmedVia: pStatus === PaymentStatus.APPROVED ? "MANUAL_CONFIRMATION" : null,
          paidAt: pStatus === PaymentStatus.APPROVED ? o.at : null,
          createdAt: o.at,
          updatedAt: o.at,
        },
      })

      if (pStatus === PaymentStatus.REFUNDED) {
        await tx.refund.create({
          data: {
            tenantId: tenant1.id,
            paymentId: payment.id,
            orderId: order.id,
            amount: dec(totalCents),
            reason: o.cancelReason ?? "Estorno solicitado",
            status: "PROCESSED",
            requestedByUserId: usersSeed[5].id,
            processedAt: o.at,
            createdAt: o.at,
          },
        })
      }
    }

    // Tenant 2 order
    await tx.order.create({
      data: {
        tenantId: tenant2.id,
        storeId: store2.id,
        orderNumber: 1001,
        code: "#BP-1001",
        customerId: custBistro.id,
        customerNameSnapshot: custBistro.name,
        customerPhoneSnapshot: custBistro.phone,
        origin: OrderOrigin.POS,
        fulfillmentType: "PICKUP",
        status: OrderStatus.CONFIRMED,
        paymentMethod: PaymentMethod.PIX,
        paymentStatus: OrderPaymentStatus.PAID,
        subtotal: dec(6290),
        deliveryFee: dec(0),
        discount: dec(0),
        total: dec(6290),
        createdAt: hoursAgo(2),
      },
    })

    // Stock movement, notifications, audit log
    await tx.stockMovement.create({
      data: {
        tenantId: tenant1.id,
        productId: pBolo.id,
        type: "OUT",
        quantityDelta: -2,
        previousQty: 6,
        newQty: 4,
        reason: "Venda nos pedidos #PF-1042 e #PF-1048",
        actorUserId: usersSeed[0].id,
        createdAt: hoursAgo(0.35),
      },
    })

    await tx.notification.createMany({
      data: [
        {
          tenantId: tenant1.id,
          type: "STOCK_LOW",
          title: "Estoque baixo: Bolo de Chocolate Belga",
          body: "Restam apenas 4 unidades em estoque (mínimo configurado: 6).",
          link: "/products",
          createdAt: hoursAgo(0.3),
        },
        {
          tenantId: tenant1.id,
          type: "ORDER_NEW",
          title: "Novo pedido #PF-1050 recebido",
          body: "Sofia Mendes realizou um pedido pelo E-Cardápio (R$ 57,80).",
          link: "/orders",
          createdAt: hoursAgo(0.05),
        },
      ],
    })

    await tx.auditLog.create({
      data: {
        tenantId: tenant1.id,
        actorUserId: usersSeed[0].id,
        actorEmail: usersSeed[0].email,
        action: "TENANT_INITIALIZED",
        entityType: "TENANT",
        entityId: tenant1.id,
        metadataJson: { source: "prisma-seed" },
      },
    })

    // Default kitchen ingredients & Ficha Técnica (Recipe BOM) for Urban Table
    await ensureDefaultIngredientsForTenant(tx, tenant1.id)
  })

  console.log("Seed PostgreSQL concluído com sucesso! (Urban Table + Bistrô Paulista)")
  return { seeded: true }
}

if (require.main === module) {
  runSeed()
    .catch((err) => {
      console.error("Erro ao executar seed PostgreSQL:", err)
      process.exit(1)
    })
    .finally(async () => {
      await prisma.$disconnect()
    })
}
