import {
  Prisma,
  RoleType,
  SubscriptionStatus,
  TenantPlan,
  TenantStatus,
} from "@prisma/client"
import { prisma, centsToDecimal, decimalToCents } from "../prisma"
import { generateToken, hashPassword, sha256 } from "../security/crypto"
import { sanitizeText, slugify } from "../utils/format"
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../errors"
import type { ActorContext } from "../auth/session"
import { recordAuditLog } from "./audit.service"
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_MATRIX,
  type RoleKey,
} from "./rbac-definitions"
import { sendTeamInvitationEmail } from "./mail.service"
import { isTestEnv } from "../env"

const ROLE_HIERARCHY: Record<RoleType, number> = {
  SUPER_ADMIN: 100,
  OWNER: 80,
  ADMIN: 60,
  MANAGER: 40,
  FINANCE: 30,
  ATTENDANT: 20,
  KITCHEN: 10,
}

async function assertStoreInTenant(tenantId: string, storeId: string | null | undefined) {
  if (!storeId) return null
  const store = await prisma.store.findFirst({
    where: { id: storeId, tenantId, deletedAt: null },
    select: { id: true },
  })
  if (!store) {
    throw new NotFoundError("Unidade/loja não encontrada neste ambiente.")
  }
  return store.id
}

// =============================================================================
// STORES & TENANT SETTINGS
// =============================================================================

export async function getTenantWorkspaceConfig(tenantId: string) {
  const [tenant, stores, subscription, members, invitations, integrations, roles] =
    await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId } }),
      prisma.store.findMany({
        where: { tenantId, deletedAt: null },
        orderBy: { createdAt: "asc" },
      }),
      prisma.subscription.findUnique({ where: { tenantId } }),
      prisma.tenantMember.findMany({
        where: { tenantId },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              status: true,
              lastLoginAt: true,
              isSuperAdmin: true,
            },
          },
          store: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.invitation.findMany({
        where: { tenantId, acceptedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.integration.findMany({
        where: { tenantId },
        orderBy: { type: "asc" },
      }),
      prisma.rolePermission.findMany(),
    ])

  if (!tenant) throw new NotFoundError("Empresa não encontrada.")

  return {
    tenant: {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      documentCnpj: tenant.documentCnpj,
      email: tenant.email,
      phone: tenant.phone,
      plan: tenant.plan,
      status: tenant.status,
      brandColor: tenant.brandColor,
      logoUrl: tenant.logoUrl,
      settings: tenant.settingsJson,
    },
    subscription: subscription
      ? {
          plan: subscription.plan,
          status: subscription.status,
          priceCents: decimalToCents(subscription.price),
          maxStores: subscription.maxStores,
          maxUsers: subscription.maxUsers,
          currentPeriodEnd: subscription.currentPeriodEnd.toISOString(),
        }
      : null,
    stores: stores.map((s) => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      phone: s.phone,
      whatsappNumber: s.whatsappNumber,
      email: s.email,
      address: s.addressJson,
      openingHours: s.openingHoursJson,
      timezone: s.timezone,
      isOpen: s.isOpen,
      deliveryEnabled: s.deliveryEnabled,
      pickupEnabled: s.pickupEnabled,
      deliveryFeeCents: decimalToCents(s.deliveryFee),
      minOrderCents: decimalToCents(s.minOrderAmount),
      onlineOrdersEnabled: s.onlineOrdersEnabled,
      lowStockAlerts: s.lowStockAlerts,
    })),
    members: members.map((m) => ({
      id: m.id,
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      phone: m.user.phone,
      role: m.role,
      storeId: m.storeId,
      storeName: m.store?.name ?? "Todas as unidades",
      active: m.active,
      customPermissions: Array.isArray(m.customPermissions)
        ? (m.customPermissions as string[])
        : [],
      deniedPermissions: Array.isArray(m.deniedPermissions)
        ? (m.deniedPermissions as string[])
        : [],
      lastLoginAt: m.user.lastLoginAt?.toISOString() ?? null,
    })),
    invitations: invitations.map((inv) => ({
      id: inv.id,
      email: inv.email,
      role: inv.role,
      expiresAt: inv.expiresAt.toISOString(),
      createdAt: inv.createdAt.toISOString(),
    })),
    integrations: integrations.map((i) => ({
      id: i.id,
      type: i.type,
      status: i.status,
      publicConfig: i.publicConfigJson,
      lastCheckedAt: i.lastCheckedAt?.toISOString() ?? null,
      lastError: i.lastError,
      updatedAt: i.updatedAt.toISOString(),
    })),
    roles: roles.length > 0
      ? roles.map((r) => ({
          role: r.role,
          label: r.label,
          description: r.description,
          permissions: Array.isArray(r.permissions) ? (r.permissions as string[]) : [],
        }))
      : Object.entries(DEFAULT_ROLE_MATRIX).map(([role, def]) => ({
          role,
          label: def.label,
          description: def.description,
          permissions: def.permissions,
        })),
    allPermissions: [...ALL_PERMISSIONS],
  }
}

export async function updateTenantSettings(
  actor: ActorContext,
  input: {
    name?: string
    email?: string
    phone?: string | null
    documentCnpj?: string | null
    brandColor?: string
    logoUrl?: string | null
    settings?: Record<string, unknown>
  }
) {
  const updated = await prisma.tenant.update({
    where: { id: actor.tenantId },
    data: {
      ...(input.name !== undefined ? { name: sanitizeText(input.name, 120) } : {}),
      ...(input.email !== undefined ? { email: input.email.trim().toLowerCase() } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.documentCnpj !== undefined ? { documentCnpj: input.documentCnpj } : {}),
      ...(input.brandColor !== undefined ? { brandColor: input.brandColor } : {}),
      ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
      ...(input.settings !== undefined
        ? { settingsJson: input.settings as Prisma.InputJsonValue }
        : {}),
    },
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "TENANT_SETTINGS_UPDATED",
    entityType: "TENANT",
    entityId: actor.tenantId,
    ipAddress: actor.ipAddress,
  })

  return updated
}

export async function upsertStore(
  actor: ActorContext,
  input: {
    id?: string
    name: string
    phone?: string | null
    whatsappNumber?: string | null
    email?: string | null
    address?: Record<string, unknown>
    openingHours?: Record<string, unknown>
    isOpen?: boolean
    deliveryEnabled?: boolean
    pickupEnabled?: boolean
    deliveryFeeCents?: number
    minOrderCents?: number
    onlineOrdersEnabled?: boolean
    lowStockAlerts?: boolean
  }
) {
  if (input.id) {
    const existing = await prisma.store.findFirst({
      where: { id: input.id, tenantId: actor.tenantId, deletedAt: null },
    })
    if (!existing) throw new NotFoundError("Loja não encontrada.")

    const updated = await prisma.store.update({
      where: { id: existing.id },
      data: {
        name: sanitizeText(input.name, 120),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.whatsappNumber !== undefined
          ? { whatsappNumber: input.whatsappNumber }
          : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.address !== undefined
          ? { addressJson: input.address as Prisma.InputJsonValue }
          : {}),
        ...(input.openingHours !== undefined
          ? { openingHoursJson: input.openingHours as Prisma.InputJsonValue }
          : {}),
        ...(input.isOpen !== undefined ? { isOpen: input.isOpen } : {}),
        ...(input.deliveryEnabled !== undefined
          ? { deliveryEnabled: input.deliveryEnabled }
          : {}),
        ...(input.pickupEnabled !== undefined
          ? { pickupEnabled: input.pickupEnabled }
          : {}),
        ...(input.deliveryFeeCents !== undefined
          ? { deliveryFee: centsToDecimal(Math.max(0, input.deliveryFeeCents)) }
          : {}),
        ...(input.minOrderCents !== undefined
          ? { minOrderAmount: centsToDecimal(Math.max(0, input.minOrderCents)) }
          : {}),
        ...(input.onlineOrdersEnabled !== undefined
          ? { onlineOrdersEnabled: input.onlineOrdersEnabled }
          : {}),
        ...(input.lowStockAlerts !== undefined
          ? { lowStockAlerts: input.lowStockAlerts }
          : {}),
      },
    })

    await recordAuditLog({
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: "STORE_UPDATED",
      entityType: "STORE",
      entityId: updated.id,
      ipAddress: actor.ipAddress,
    })

    return updated
  }

  const subscription = await prisma.subscription.findUnique({
    where: { tenantId: actor.tenantId },
  })
  if (subscription) {
    const activeStores = await prisma.store.count({
      where: { tenantId: actor.tenantId, deletedAt: null },
    })
    if (activeStores >= subscription.maxStores) {
      throw new ValidationError(
        `Limite do plano atingido: máximo de ${subscription.maxStores} unidade(s). Faça upgrade do plano para adicionar mais lojas.`
      )
    }
  }

  const slug = `${slugify(input.name) || "unidade"}-${Date.now().toString(36).slice(-4)}`
  const created = await prisma.store.create({
    data: {
      tenantId: actor.tenantId,
      name: sanitizeText(input.name, 120),
      slug,
      phone: input.phone ?? null,
      whatsappNumber: input.whatsappNumber ?? null,
      email: input.email ?? null,
      addressJson: (input.address ?? {}) as Prisma.InputJsonValue,
      openingHoursJson: (input.openingHours ?? {}) as Prisma.InputJsonValue,
      isOpen: input.isOpen ?? true,
      deliveryEnabled: input.deliveryEnabled ?? true,
      pickupEnabled: input.pickupEnabled ?? true,
      deliveryFee: centsToDecimal(Math.max(0, input.deliveryFeeCents ?? 800)),
      minOrderAmount: centsToDecimal(Math.max(0, input.minOrderCents ?? 0)),
      onlineOrdersEnabled: input.onlineOrdersEnabled ?? true,
      lowStockAlerts: input.lowStockAlerts ?? true,
    },
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "STORE_CREATED",
    entityType: "STORE",
    entityId: created.id,
    ipAddress: actor.ipAddress,
  })

  return created
}

// =============================================================================
// TEAM MEMBERS, ROLES & INVITATIONS
// =============================================================================

export async function inviteMember(
  actor: ActorContext,
  input: {
    email: string
    name?: string
    password?: string
    role: RoleType
    storeId?: string | null
  }
) {
  if (input.role === RoleType.SUPER_ADMIN && !actor.isSuperAdmin) {
    throw new ForbiddenError("Apenas Super Admins podem atribuir a função SUPER_ADMIN.")
  }
  if (
    !actor.isSuperAdmin &&
    ROLE_HIERARCHY[input.role] >= ROLE_HIERARCHY[actor.role as RoleType] &&
    actor.role !== "OWNER"
  ) {
    throw new ForbiddenError(
      "Você não pode atribuir uma função igual ou superior à sua."
    )
  }

  const validStoreId = await assertStoreInTenant(
    actor.tenantId,
    input.storeId !== undefined ? input.storeId : actor.storeId
  )

  const subscription = await prisma.subscription.findUnique({
    where: { tenantId: actor.tenantId },
  })
  if (subscription) {
    const activeMembers = await prisma.tenantMember.count({
      where: { tenantId: actor.tenantId, active: true },
    })
    if (activeMembers >= subscription.maxUsers) {
      throw new ValidationError(
        `Limite do plano atingido: máximo de ${subscription.maxUsers} usuário(s) ativos.`
      )
    }
  }

  const email = input.email.trim().toLowerCase()
  const existingUser = await prisma.user.findUnique({ where: { email } })

  if (existingUser) {
    const existingMember = await prisma.tenantMember.findUnique({
      where: {
        tenantId_userId: { tenantId: actor.tenantId, userId: existingUser.id },
      },
    })
    if (existingMember) {
      throw new ConflictError("Este usuário já faz parte da equipe.")
    }
  }

  // If password + name provided by admin for a brand-new user, create account directly
  if (!existingUser && input.name && input.password && input.password.length >= 8) {
    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: sanitizeText(input.name!, 120),
          email,
          passwordHash: hashPassword(input.password!),
          emailVerifiedAt: new Date(),
        },
      })
      const member = await tx.tenantMember.create({
        data: {
          tenantId: actor.tenantId,
          storeId: validStoreId,
          userId: user.id,
          role: input.role,
          active: true,
        },
      })
      return { user, member }
    })

    await recordAuditLog({
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: "MEMBER_CREATED",
      entityType: "USER",
      entityId: created.user.id,
      ipAddress: actor.ipAddress,
      metadata: { email, role: input.role },
    })

    return { mode: "created_user", member: created.member }
  }

  // Always use explicit invitation flow (including for existing users of other tenants, requiring consent)
  const rawToken = generateToken(24)
  const invite = await prisma.invitation.create({
    data: {
      tenantId: actor.tenantId,
      storeId: validStoreId,
      email,
      role: input.role,
      tokenHash: sha256(rawToken),
      invitedBy: actor.userId,
      expiresAt: new Date(Date.now() + 7 * 86400 * 1000),
    },
  })

  const mailResult = await sendTeamInvitationEmail({
    to: email,
    tenantName: actor.tenantName,
    roleLabel: DEFAULT_ROLE_MATRIX[input.role as RoleKey]?.label || input.role,
    inviterName: actor.name,
    token: rawToken,
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "INVITATION_CREATED",
    entityType: "INVITATION",
    entityId: invite.id,
    ipAddress: actor.ipAddress,
    metadata: { email, role: input.role, emailDelivered: mailResult.delivered },
  })

  return {
    mode: "invited",
    emailSent: mailResult.delivered,
    invitation: {
      id: invite.id,
      email: invite.email,
      role: invite.role,
      storeId: invite.storeId,
      expiresAt: invite.expiresAt.toISOString(),
    },
    inviteToken: isTestEnv() ? rawToken : undefined,
  }
}

export async function updateMemberPermissions(
  actor: ActorContext,
  memberId: string,
  input: {
    role?: RoleType
    active?: boolean
    storeId?: string | null
    customPermissions?: string[]
    deniedPermissions?: string[]
  }
) {
  const existing = await prisma.tenantMember.findFirst({
    where: { id: memberId, tenantId: actor.tenantId },
    include: { user: { select: { isSuperAdmin: true } } },
  })
  if (!existing) throw new NotFoundError("Membro da equipe não encontrado.")

  if (!actor.isSuperAdmin) {
    if (existing.user.isSuperAdmin || existing.role === RoleType.SUPER_ADMIN) {
      throw new ForbiddenError("Não é permitido alterar um Super Admin.")
    }
    if (
      existing.role === RoleType.OWNER &&
      actor.role !== "OWNER"
    ) {
      throw new ForbiddenError("Apenas Proprietários podem alterar outro Proprietário.")
    }
    if (input.role === RoleType.SUPER_ADMIN) {
      throw new ForbiddenError("Apenas Super Admins podem definir SUPER_ADMIN.")
    }
    if (
      input.role !== undefined &&
      input.role === RoleType.OWNER &&
      actor.role !== "OWNER"
    ) {
      throw new ForbiddenError("Apenas Proprietários podem promover para Proprietário.")
    }
  }

  const validStoreId =
    input.storeId !== undefined
      ? await assertStoreInTenant(actor.tenantId, input.storeId)
      : undefined

  const updated = await prisma.tenantMember.update({
    where: { id: existing.id },
    data: {
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(validStoreId !== undefined ? { storeId: validStoreId } : {}),
      ...(input.customPermissions !== undefined
        ? { customPermissions: input.customPermissions }
        : {}),
      ...(input.deniedPermissions !== undefined
        ? { deniedPermissions: input.deniedPermissions }
        : {}),
    },
  })

  await recordAuditLog({
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "MEMBER_PERMISSIONS_UPDATED",
    entityType: "TENANT_MEMBER",
    entityId: updated.id,
    ipAddress: actor.ipAddress,
    metadata: { role: updated.role, active: updated.active },
  })

  return updated
}

// =============================================================================
// SUPER ADMIN: GLOBAL TENANTS, PLANS & AUDIT
// =============================================================================

export async function listAllTenantsForSuperAdmin() {
  const tenants = await prisma.tenant.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      subscription: true,
      _count: {
        select: {
          stores: true,
          members: true,
          orders: true,
          products: true,
          customers: true,
        },
      },
    },
  })

  return tenants.map((t) => ({
    id: t.id,
    name: t.name,
    slug: t.slug,
    email: t.email,
    phone: t.phone,
    documentCnpj: t.documentCnpj,
    plan: t.plan,
    status: t.status,
    brandColor: t.brandColor,
    subscription: t.subscription
      ? {
          plan: t.subscription.plan,
          status: t.subscription.status,
          priceCents: decimalToCents(t.subscription.price),
          maxStores: t.subscription.maxStores,
          maxUsers: t.subscription.maxUsers,
          currentPeriodEnd: t.subscription.currentPeriodEnd.toISOString(),
        }
      : null,
    counts: t._count,
    createdAt: t.createdAt.toISOString(),
  }))
}

export async function createTenantBySuperAdmin(
  actor: ActorContext,
  input: {
    name: string
    email: string
    phone?: string
    documentCnpj?: string
    plan?: TenantPlan
    ownerName?: string
    ownerPassword?: string
  }
) {
  if (!actor.isSuperAdmin) {
    throw new ForbiddenError("Apenas Super Admins podem criar novas empresas.")
  }

  const baseSlug = slugify(input.name) || `empresa-${Date.now().toString(36)}`
  const slugExists = await prisma.tenant.findUnique({ where: { slug: baseSlug } })
  const slug = slugExists ? `${baseSlug}-${Math.random().toString(36).slice(2, 5)}` : baseSlug

  const plan = input.plan ?? TenantPlan.PRO
  const planConfig = {
    STARTER: { price: 14900, stores: 1, users: 5 },
    PRO: { price: 29900, stores: 5, users: 25 },
    ENTERPRISE: { price: 69900, stores: 50, users: 200 },
  }[plan]

  const created = await prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({
      data: {
        name: sanitizeText(input.name, 120),
        slug,
        email: input.email.trim().toLowerCase(),
        phone: input.phone || null,
        documentCnpj: input.documentCnpj || null,
        plan,
        status: TenantStatus.ACTIVE,
      },
    })

    const store = await tx.store.create({
      data: {
        tenantId: tenant.id,
        name: `${tenant.name} — Matriz`,
        slug: `${slug}-matriz`,
        email: tenant.email,
        phone: tenant.phone,
      },
    })

    await tx.menuSettings.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        slug,
        title: tenant.name,
        publicationStatus: "DRAFT",
      },
    })

    await tx.subscription.create({
      data: {
        tenantId: tenant.id,
        plan,
        status: SubscriptionStatus.ACTIVE,
        price: centsToDecimal(planConfig.price),
        maxStores: planConfig.stores,
        maxUsers: planConfig.users,
        currentPeriodEnd: new Date(Date.now() + 30 * 86400 * 1000),
      },
    })

    // Link super admin for oversight
    await tx.tenantMember.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        userId: actor.userId,
        role: RoleType.SUPER_ADMIN,
        active: true,
      },
    })

    if (input.ownerName && input.ownerPassword && input.ownerPassword.length >= 8) {
      const existingOwner = await tx.user.findUnique({
        where: { email: tenant.email },
      })
      const ownerUser =
        existingOwner ??
        (await tx.user.create({
          data: {
            name: sanitizeText(input.ownerName, 120),
            email: tenant.email,
            passwordHash: hashPassword(input.ownerPassword),
            emailVerifiedAt: new Date(),
          },
        }))

      await tx.tenantMember.upsert({
        where: {
          tenantId_userId: { tenantId: tenant.id, userId: ownerUser.id },
        },
        update: { role: RoleType.OWNER, active: true },
        create: {
          tenantId: tenant.id,
          storeId: store.id,
          userId: ownerUser.id,
          role: RoleType.OWNER,
          active: true,
        },
      })
    }

    return tenant
  })

  await recordAuditLog({
    tenantId: created.id,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "SUPERADMIN_TENANT_CREATED",
    entityType: "TENANT",
    entityId: created.id,
    ipAddress: actor.ipAddress,
    metadata: { name: created.name, plan },
  })

  return created
}

export async function updateTenantPlanOrStatus(
  actor: ActorContext,
  tenantId: string,
  input: {
    status?: TenantStatus
    plan?: TenantPlan
    subscriptionStatus?: SubscriptionStatus
  }
) {
  if (!actor.isSuperAdmin) {
    throw new ForbiddenError("Acesso restrito a Super Admins.")
  }

  const existing = await prisma.tenant.findUnique({ where: { id: tenantId } })
  if (!existing) throw new NotFoundError("Empresa não encontrada.")

  const plan = input.plan ?? existing.plan
  const planConfig = {
    STARTER: { price: 14900, stores: 1, users: 5 },
    PRO: { price: 29900, stores: 5, users: 25 },
    ENTERPRISE: { price: 69900, stores: 50, users: 200 },
  }[plan]

  const updated = await prisma.$transaction(async (tx) => {
    const t = await tx.tenant.update({
      where: { id: tenantId },
      data: {
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.plan !== undefined ? { plan: input.plan } : {}),
      },
    })

    await tx.subscription.upsert({
      where: { tenantId },
      update: {
        plan,
        ...(input.subscriptionStatus ? { status: input.subscriptionStatus } : {}),
        price: centsToDecimal(planConfig.price),
        maxStores: planConfig.stores,
        maxUsers: planConfig.users,
      },
      create: {
        tenantId,
        plan,
        status: input.subscriptionStatus ?? SubscriptionStatus.ACTIVE,
        price: centsToDecimal(planConfig.price),
        maxStores: planConfig.stores,
        maxUsers: planConfig.users,
        currentPeriodEnd: new Date(Date.now() + 30 * 86400 * 1000),
      },
    })

    return t
  })

  await recordAuditLog({
    tenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "SUPERADMIN_TENANT_UPDATED",
    entityType: "TENANT",
    entityId: tenantId,
    ipAddress: actor.ipAddress,
    metadata: input,
  })

  return updated
}

export async function listAuditLogs(
  actor: ActorContext,
  params: { global?: boolean; limit?: number } = {}
) {
  const take = Math.min(200, Math.max(1, params.limit ?? 60))
  const where: Prisma.AuditLogWhereInput =
    params.global && actor.isSuperAdmin ? {} : { tenantId: actor.tenantId }

  const logs = await prisma.auditLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
  })

  return logs.map((l) => ({
    id: l.id,
    tenantId: l.tenantId,
    actorEmail: l.actorEmail,
    action: l.action,
    entityType: l.entityType,
    entityId: l.entityId,
    ipAddress: l.ipAddress,
    metadata: l.metadataJson,
    createdAt: l.createdAt.toISOString(),
  }))
}

export async function listNotifications(actor: ActorContext) {
  const items = await prisma.notification.findMany({
    where: {
      tenantId: actor.tenantId,
      OR: [{ userId: null }, { userId: actor.userId }],
    },
    orderBy: { createdAt: "desc" },
    take: 30,
  })
  return {
    items: items.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      link: n.link,
      readAt: n.readAt?.toISOString() ?? null,
      createdAt: n.createdAt.toISOString(),
    })),
    unreadCount: items.filter((n) => !n.readAt).length,
  }
}

export async function markNotificationsRead(
  actor: ActorContext,
  notificationId?: string
) {
  await prisma.notification.updateMany({
    where: {
      tenantId: actor.tenantId,
      ...(notificationId ? { id: notificationId } : {}),
      OR: [{ userId: null }, { userId: actor.userId }],
      readAt: null,
    },
    data: { readAt: new Date() },
  })
  return { ok: true }
}
