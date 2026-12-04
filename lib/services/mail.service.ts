import nodemailer from "nodemailer"
import { getAppUrl } from "@/lib/env"
import { logger } from "@/lib/logger"
import { escapeHtml } from "@/lib/utils/format"

export interface MailDeliveryResult {
  delivered: boolean
  provider: "resend" | "smtp" | "none"
}

export function isMailConfigured(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() ||
      (process.env.SMTP_HOST?.trim() &&
        process.env.SMTP_USER?.trim() &&
        process.env.SMTP_PASS?.trim())
  )
}

function getFromAddress(): string {
  return process.env.SMTP_FROM?.trim() || "Profiza <no-reply@profiza.com.br>"
}

async function sendEmail(params: {
  to: string
  subject: string
  html: string
  text: string
}): Promise<MailDeliveryResult> {
  const from = getFromAddress()

  // 1. Prefer Resend HTTP API when configured
  const resendKey = process.env.RESEND_API_KEY?.trim()
  if (resendKey) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from,
          to: [params.to],
          subject: params.subject,
          html: params.html,
          text: params.text,
        }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) {
        const body = await res.text().catch(() => "")
        logger.error("Resend email delivery failed", {
          status: res.status,
          body: body.slice(0, 300),
        })
        return { delivered: false, provider: "resend" }
      }
      logger.info("Transactional email sent via Resend", { subject: params.subject })
      return { delivered: true, provider: "resend" }
    } catch (error) {
      logger.error("Resend email exception", {
        message: error instanceof Error ? error.message : String(error),
      })
      return { delivered: false, provider: "resend" }
    }
  }

  // 2. Fallback to generic SMTP via Nodemailer
  const host = process.env.SMTP_HOST?.trim()
  const user = process.env.SMTP_USER?.trim()
  const pass = process.env.SMTP_PASS?.trim()
  if (host && user && pass) {
    try {
      const port = Number.parseInt(process.env.SMTP_PORT || "587", 10)
      const transporter = nodemailer.createTransport({
        host,
        port: Number.isFinite(port) ? port : 587,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      })
      await transporter.sendMail({
        from,
        to: params.to,
        subject: params.subject,
        html: params.html,
        text: params.text,
      })
      logger.info("Transactional email sent via SMTP", { subject: params.subject })
      return { delivered: true, provider: "smtp" }
    } catch (error) {
      logger.error("SMTP email delivery failed", {
        message: error instanceof Error ? error.message : String(error),
      })
      return { delivered: false, provider: "smtp" }
    }
  }

  logger.warn("Email skipped: no RESEND_API_KEY or SMTP credentials configured", {
    subject: params.subject,
  })
  return { delivered: false, provider: "none" }
}

function wrapBrandHtml(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<body style="margin:0;padding:24px;background:#f8fafc;font-family:system-ui,-apple-system,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:28px;">
    <div style="font-weight:700;font-size:18px;color:#2563eb;margin-bottom:16px;">Profiza</div>
    <h1 style="font-size:18px;margin:0 0 12px 0;color:#0f172a;">${escapeHtml(title)}</h1>
    <div style="font-size:14px;line-height:1.6;color:#334155;">${bodyHtml}</div>
    <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 12px;" />
    <p style="font-size:12px;color:#64748b;margin:0;">Se você não solicitou este e-mail, basta ignorá-lo.</p>
  </div>
</body>
</html>`
}

export async function sendVerificationEmail(params: {
  to: string
  name: string
  token: string
}): Promise<MailDeliveryResult> {
  const verifyUrl = `${getAppUrl()}/login?mode=verify&token=${encodeURIComponent(params.token)}`
  return sendEmail({
    to: params.to,
    subject: "Confirme seu e-mail no Profiza",
    html: wrapBrandHtml(
      "Confirme seu e-mail",
      `<p>Olá, <strong>${escapeHtml(params.name)}</strong>!</p>
       <p>Clique no botão abaixo para verificar seu endereço de e-mail e ativar todos os recursos da sua conta.</p>
       <p style="margin:20px 0;"><a href="${escapeHtml(verifyUrl)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Confirmar e-mail</a></p>
       <p style="font-size:12px;color:#64748b;">Link válido por 24 horas.</p>`
    ),
    text: `Olá, ${params.name}! Confirme seu e-mail no Profiza acessando: ${verifyUrl}`,
  })
}

export async function sendPasswordResetEmail(params: {
  to: string
  name: string
  token: string
}): Promise<MailDeliveryResult> {
  const resetUrl = `${getAppUrl()}/login?mode=reset&token=${encodeURIComponent(params.token)}`
  return sendEmail({
    to: params.to,
    subject: "Redefinição de senha — Profiza",
    html: wrapBrandHtml(
      "Redefinir sua senha",
      `<p>Olá, <strong>${escapeHtml(params.name)}</strong>.</p>
       <p>Recebemos uma solicitação para redefinir a senha da sua conta Profiza.</p>
       <p style="margin:20px 0;"><a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Criar nova senha</a></p>
       <p style="font-size:12px;color:#64748b;">Este link expira em 1 hora e só pode ser usado uma vez.</p>`
    ),
    text: `Olá, ${params.name}. Redefina sua senha no Profiza acessando: ${resetUrl} (válido por 1 hora).`,
  })
}

export async function sendTeamInvitationEmail(params: {
  to: string
  tenantName: string
  roleLabel: string
  inviterName: string
  token: string
}): Promise<MailDeliveryResult> {
  const inviteUrl = `${getAppUrl()}/accept-invite?token=${encodeURIComponent(params.token)}`
  return sendEmail({
    to: params.to,
    subject: `Convite para a equipe ${params.tenantName} — Profiza`,
    html: wrapBrandHtml(
      `Você foi convidado para ${params.tenantName}`,
      `<p><strong>${escapeHtml(params.inviterName)}</strong> convidou você para participar da equipe de <strong>${escapeHtml(params.tenantName)}</strong> como <strong>${escapeHtml(params.roleLabel)}</strong>.</p>
       <p style="margin:20px 0;"><a href="${escapeHtml(inviteUrl)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Aceitar convite</a></p>
       <p style="font-size:12px;color:#64748b;">Este convite expira em 7 dias.</p>`
    ),
    text: `${params.inviterName} convidou você para ${params.tenantName} (${params.roleLabel}). Aceite em: ${inviteUrl}`,
  })
}
