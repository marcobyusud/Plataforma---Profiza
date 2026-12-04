import { RoleType } from "@prisma/client"
import {
  isMailConfigured,
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "./mail.service"
import { resolveEffectivePermissions, type RoleKey } from "./rbac-definitions"
import { isTestEnv } from "../env"
import { prisma } from "../prisma"
import {
  generateToken,
  hashPassword,
  sha256,
  verifyPassword,
} from "../security/crypto"
import { checkRateLimit } from "../security/rate-limit"
import { sanitizeText, slugify } from "../utils/format"
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../errors"
import {
  createSessionRecord,
  type ActorContext,
} from "../auth/session"
import { recordAuditLog } from "./audit.service"
import { logger } from "../logger"

const MAX_FAILED_ATTEMPTS = 5
const LOCKOUT_MINUTES = 15

export interface RegisterInput {
  name: string
  email: string
  password: string
  phone?: string
  companyName: string
  ipAddress?: string | null
  userAgent?: string | null
}

export async function registerUser(input: RegisterInput) {
  const email = input.email.trim().toLowerCase()
  checkRateLimit(`register:${input.ipAddress || "unknown"}`, 10, 15 * 60 * 1000)

  if (input.password.length < 8) {
    throw new ValidationError("A senha deve ter pelo menos 8 caracteres.")
  }

  const existing = await prisma.user.findUnique({ where: { email } })
  if (existing) {
    throw new ConflictError("Já existe uma conta cadastrada com este e-mail.")
  }

  const baseSlug = slugify(input.companyName) || `loja-${Date.now().toString(36)}`
  const slugConflict = await prisma.tenant.findUnique({ where: { slug: baseSlug } })
  const finalSlug = slugConflict
    ? `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`
    : baseSlug

  const passwordHash = hashPassword(input.password)
  const verificationToken = generateToken(24)
  const verificationHash = sha256(verificationToken)
  const nextMonth = new Date(Date.now() + 30 * 86400 * 1000)

  const result = await prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({
      data: {
        name: input.companyName.trim(),
        slug: finalSlug,
        email,
        phone: input.phone?.trim() || null,
        plan: "STARTER",
        status: "TRIAL",
      },
    })

    const store = await tx.store.create({
      data: {
        tenantId: tenant.id,
        name: input.companyName.trim(),
        slug: finalSlug,
        email,
        phone: input.phone?.trim() || null,
      },
    })

    await tx.menuSettings.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        slug: finalSlug,
        title: input.companyName.trim(),
        publicationStatus: "DRAFT",
      },
    })

    await tx.subscription.create({
      data: {
        tenantId: tenant.id,
        plan: "STARTER",
        status: "TRIAL",
        price: 149.0,
        maxStores: 1,
        maxUsers: 5,
        currentPeriodEnd: nextMonth,
      },
    })

    const user = await tx.user.create({
      data: {
        name: input.name.trim(),
        email,
        passwordHash,
        phone: input.phone?.trim() || null,
        isSuperAdmin: false,
        status: "ACTIVE",
      },
    })

    await tx.tenantMember.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        userId: user.id,
        role: RoleType.OWNER,
        active: true,
      },
    })

    await tx.emailVerification.create({
      data: {
        userId: user.id,
        tokenHash: verificationHash,
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
      },
    })

    return { user, tenant, store }
  })

  const { rawToken, session } = await createSessionRecord({
    userId: result.user.id,
    tenantId: result.tenant.id,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  })

  await recordAuditLog({
    tenantId: result.tenant.id,
    actorUserId: result.user.id,
    actorEmail: result.user.email,
    action: "USER_REGISTERED",
    entityType: "USER",
    entityId: result.user.id,
    ipAddress: input.ipAddress,
    metadata: { tenantSlug: result.tenant.slug },
  })

  const mailResult = await sendVerificationEmail({
    to: result.user.email,
    name: result.user.name,
    token: verificationToken,
  })

  logger.info("User registered", {
    userId: result.user.id,
    tenantId: result.tenant.id,
    verificationEmailSent: mailResult.delivered,
  })

  return {
    rawToken,
    session,
    verificationEmailSent: mailResult.delivered,
    verificationToken: isTestEnv() ? verificationToken : undefined,
    user: {
      id: result.user.id,
      name: result.user.name,
      email: result.user.email,
      tenantId: result.tenant.id,
      tenantName: result.tenant.name,
      role: "OWNER" as const,
    },
  }
}

export async function loginUser(input: {
  email: string
  password: string
  ipAddress?: string | null
  userAgent?: string | null
}) {
  const email = input.email.trim().toLowerCase()
  checkRateLimit(`login:ip:${input.ipAddress || "unknown"}`, 25, 15 * 60 * 1000)
  checkRateLimit(`login:email:${email}`, 12, 15 * 60 * 1000)

  const user = await prisma.user.findUnique({
    where: { email },
    include: {
      memberships: {
        where: { active: true },
        include: { tenant: true },
        orderBy: { createdAt: "asc" },
      },
    },
  })

  if (!user) {
    throw new AuthError("E-mail ou senha inválidos.")
  }

  if (user.status !== "ACTIVE") {
    throw new AuthError("Esta conta está desativada. Contate o administrador.")
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000)
    throw new AuthError(
      `Conta temporariamente bloqueada por tentativas inválidas. Tente novamente em ${mins} min.`
    )
  }

  const valid = verifyPassword(input.password, user.passwordHash)
  if (!valid) {
    const attempts = user.failedLoginAttempts + 1
    const lockUntil =
      attempts >= MAX_FAILED_ATTEMPTS
        ? new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000)
        : null

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: attempts,
        lockedUntil: lockUntil,
      },
    })

    await recordAuditLog({
      actorUserId: user.id,
      actorEmail: user.email,
      action: "LOGIN_FAILED",
      entityType: "USER",
      entityId: user.id,
      ipAddress: input.ipAddress,
      metadata: { attempts, locked: Boolean(lockUntil) },
    })

    throw new AuthError("E-mail ou senha inválidos.")
  }

  const activeMembership = user.memberships.find(
    (m) => m.tenant.status !== "SUSPENDED" && m.tenant.status !== "CANCELLED"
  )
  if (!activeMembership) {
    throw new AuthError("Nenhuma empresa ativa vinculada a este usuário.")
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
    },
  })

  const { rawToken, session } = await createSessionRecord({
    userId: user.id,
    tenantId: activeMembership.tenantId,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  })

  await recordAuditLog({
    tenantId: activeMembership.tenantId,
    actorUserId: user.id,
    actorEmail: user.email,
    action: "LOGIN_SUCCESS",
    entityType: "SESSION",
    entityId: session.id,
    ipAddress: input.ipAddress,
  })

  return {
    rawToken,
    session,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      isSuperAdmin: user.isSuperAdmin,
      tenantId: activeMembership.tenantId,
      tenantName: activeMembership.tenant.name,
      role: activeMembership.role,
    },
  }
}

export async function logoutSession(sessionId: string, actor?: ActorContext | null) {
  await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  })

  if (actor) {
    await recordAuditLog({
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      action: "LOGOUT",
      entityType: "SESSION",
      entityId: sessionId,
      ipAddress: actor.ipAddress,
    })
  }
}

export async function listUserSessions(userId: string) {
  return prisma.session.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { lastSeenAt: "desc" },
    select: {
      id: true,
      deviceName: true,
      ipAddress: true,
      lastSeenAt: true,
      createdAt: true,
      expiresAt: true,
      tenant: { select: { id: true, name: true } },
    },
  })
}

export async function revokeUserSession(userId: string, targetSessionId: string) {
  const updated = await prisma.session.updateMany({
    where: { id: targetSessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
  if (updated.count === 0) {
    throw new NotFoundError("Sessão não encontrada.")
  }
}

export async function switchActiveTenant(actor: ActorContext, targetTenantId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: targetTenantId } })
  if (!tenant || tenant.status === "SUSPENDED" || tenant.status === "CANCELLED") {
    throw new NotFoundError("Empresa não encontrada ou inativa.")
  }

  if (!actor.isSuperAdmin) {
    const member = await prisma.tenantMember.findUnique({
      where: {
        tenantId_userId: { tenantId: targetTenantId, userId: actor.userId },
      },
    })
    if (!member || !member.active) {
      throw new AuthError("Você não pertence à empresa selecionada.")
    }
  }

  await prisma.session.update({
    where: { id: actor.sessionId },
    data: { tenantId: targetTenantId },
  })

  await recordAuditLog({
    tenantId: targetTenantId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    action: "TENANT_SWITCHED",
    entityType: "TENANT",
    entityId: targetTenantId,
    ipAddress: actor.ipAddress,
  })

  return tenant
}

export async function revokeOtherSessions(userId: string, currentSessionId: string) {
  const result = await prisma.session.updateMany({
    where: {
      userId,
      id: { not: currentSessionId },
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  })
  return { revokedCount: result.count }
}

export async function requestPasswordReset(emailRaw: string, ipAddress?: string | null) {
  const email = emailRaw.trim().toLowerCase()
  checkRateLimit(`forgot:${ipAddress || "unknown"}`, 10, 15 * 60 * 1000)

  const mailConfigured = isMailConfigured()
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) {
    // Always return neutral response to prevent account enumeration
    return { sent: true, smtpConfigured: mailConfigured, devToken: undefined as string | undefined }
  }

  const rawToken = generateToken(24)
  const tokenHash = sha256(rawToken)
  await prisma.passwordReset.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  })

  await sendPasswordResetEmail({
    to: user.email,
    name: user.name,
    token: rawToken,
  })

  await recordAuditLog({
    actorUserId: user.id,
    actorEmail: user.email,
    action: "PASSWORD_RESET_REQUESTED",
    entityType: "USER",
    entityId: user.id,
    ipAddress,
  })

  return {
    sent: true,
    smtpConfigured: mailConfigured,
    devToken: isTestEnv() ? rawToken : undefined,
  }
}

export async function inspectTeamInvitation(rawToken: string) {
  const tokenHash = sha256(rawToken.trim())
  const invite = await prisma.invitation.findUnique({
    where: { tokenHash },
    include: {
      tenant: { select: { id: true, name: true, status: true } },
    },
  })
  if (
    !invite ||
    invite.acceptedAt ||
    invite.expiresAt <= new Date() ||
    invite.tenant.status === "SUSPENDED" ||
    invite.tenant.status === "CANCELLED"
  ) {
    throw new NotFoundError("Convite inválido, já utilizado ou expirado.")
  }

  const existingUser = await prisma.user.findUnique({
    where: { email: invite.email },
    select: { id: true, name: true },
  })

  return {
    id: invite.id,
    email: invite.email,
    role: invite.role,
    tenantName: invite.tenant.name,
    expiresAt: invite.expiresAt.toISOString(),
    requiresAccountCreation: !existingUser,
  }
}

export async function acceptTeamInvitation(input: {
  token: string
  name?: string
  password?: string
  ipAddress?: string | null
  userAgent?: string | null
}) {
  const tokenHash = sha256(input.token.trim())
  const invite = await prisma.invitation.findUnique({
    where: { tokenHash },
    include: { tenant: true },
  })
  if (
    !invite ||
    invite.acceptedAt ||
    invite.expiresAt <= new Date() ||
    invite.tenant.status === "SUSPENDED" ||
    invite.tenant.status === "CANCELLED"
  ) {
    throw new ValidationError("Convite inválido, já utilizado ou expirado.")
  }

  const result = await prisma.$transaction(async (tx) => {
    let user = await tx.user.findUnique({ where: { email: invite.email } })
    if (!user) {
      if (!input.name || input.name.trim().length < 2) {
        throw new ValidationError("Informe seu nome completo para criar o acesso.")
      }
      if (!input.password || input.password.length < 8) {
        throw new ValidationError("Defina uma senha com no mínimo 8 caracteres.")
      }
      user = await tx.user.create({
        data: {
          name: sanitizeText(input.name, 120),
          email: invite.email,
          passwordHash: hashPassword(input.password),
          emailVerifiedAt: new Date(),
        },
      })
    }

    const membership = await tx.tenantMember.upsert({
      where: {
        tenantId_userId: { tenantId: invite.tenantId, userId: user.id },
      },
      update: {
        role: invite.role,
        storeId: invite.storeId,
        active: true,
      },
      create: {
        tenantId: invite.tenantId,
        storeId: invite.storeId,
        userId: user.id,
        role: invite.role,
        active: true,
      },
    })

    await tx.invitation.update({
      where: { id: invite.id },
      data: { acceptedAt: new Date() },
    })

    return { user, membership }
  })

  const { rawToken, session } = await createSessionRecord({
    userId: result.user.id,
    tenantId: invite.tenantId,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  })

  await recordAuditLog({
    tenantId: invite.tenantId,
    actorUserId: result.user.id,
    actorEmail: result.user.email,
    action: "INVITATION_ACCEPTED",
    entityType: "INVITATION",
    entityId: invite.id,
    ipAddress: input.ipAddress,
    metadata: { role: invite.role },
  })

  const perms = resolveEffectivePermissions(
    result.membership.role as RoleKey,
    result.user.isSuperAdmin
  )

  return {
    rawToken,
    session,
    permissions: Array.from(perms),
    user: {
      id: result.user.id,
      name: result.user.name,
      email: result.user.email,
      isSuperAdmin: result.user.isSuperAdmin,
      tenantId: invite.tenantId,
      tenantName: invite.tenant.name,
      role: result.membership.role,
    },
  }
}

export async function resetPassword(input: {
  token: string
  newPassword: string
  ipAddress?: string | null
}) {
  if (input.newPassword.length < 8) {
    throw new ValidationError("A nova senha deve ter no mínimo 8 caracteres.")
  }

  const tokenHash = sha256(input.token.trim())
  const reset = await prisma.passwordReset.findUnique({
    where: { tokenHash },
    include: { user: true },
  })

  if (!reset || reset.usedAt || reset.expiresAt <= new Date()) {
    throw new ValidationError("Token de recuperação inválido ou expirado.")
  }

  const newHash = hashPassword(input.newPassword)

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: reset.userId },
      data: {
        passwordHash: newHash,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    })
    await tx.passwordReset.update({
      where: { id: reset.id },
      data: { usedAt: new Date() },
    })
    // Revoke all existing sessions on password reset
    await tx.session.updateMany({
      where: { userId: reset.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  })

  await recordAuditLog({
    actorUserId: reset.userId,
    actorEmail: reset.user.email,
    action: "PASSWORD_RESET_COMPLETED",
    entityType: "USER",
    entityId: reset.userId,
    ipAddress: input.ipAddress,
  })

  return { ok: true }
}

export async function verifyEmailToken(token: string) {
  const tokenHash = sha256(token.trim())
  const record = await prisma.emailVerification.findUnique({
    where: { tokenHash },
  })
  if (!record || record.verifiedAt || record.expiresAt <= new Date()) {
    throw new ValidationError("Token de verificação de e-mail inválido ou expirado.")
  }

  await prisma.$transaction([
    prisma.emailVerification.update({
      where: { id: record.id },
      data: { verifiedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: record.userId },
      data: { emailVerifiedAt: new Date() },
    }),
  ])

  return { ok: true }
}
