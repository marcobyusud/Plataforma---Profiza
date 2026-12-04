/**
 * Cleanup job for expired sessions, password resets, email verifications,
 * abandoned carts/handoffs, and old processed webhook events (>90 days).
 *
 * Run manually: `npm run db:cleanup`
 * Production: configure a daily Railway Cron Job running `npm run db:cleanup`.
 */
import { CartStatus, HandoffStatus } from "@prisma/client"
import { prisma } from "../lib/prisma"

async function main() {
  const now = new Date()
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000)
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 24 * 3600 * 1000)

  const [sessions, resets, verifications, handoffs, expiredCarts, oldWebhooks] =
    await Promise.all([
      prisma.session.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: now } },
            { revokedAt: { lt: sevenDaysAgo } },
          ],
        },
      }),
      prisma.passwordReset.deleteMany({
        where: {
          OR: [{ expiresAt: { lt: now } }, { usedAt: { lt: sevenDaysAgo } }],
        },
      }),
      prisma.emailVerification.deleteMany({
        where: {
          OR: [{ expiresAt: { lt: now } }, { verifiedAt: { lt: sevenDaysAgo } }],
        },
      }),
      prisma.cartHandoff.updateMany({
        where: {
          status: HandoffStatus.CREATED,
          expiresAt: { lt: now },
        },
        data: { status: HandoffStatus.EXPIRED },
      }),
      prisma.cart.updateMany({
        where: {
          status: {
            in: [
              CartStatus.ACTIVE,
              CartStatus.READY,
              CartStatus.HANDOFF_CREATED,
              CartStatus.AWAITING_WHATSAPP,
            ],
          },
          expiresAt: { lt: now },
        },
        data: { status: CartStatus.EXPIRED },
      }),
      prisma.webhookEvent.deleteMany({
        where: {
          processed: true,
          createdAt: { lt: ninetyDaysAgo },
        },
      }),
    ])

  console.log(
    JSON.stringify({
      event: "db_cleanup_completed",
      timestamp: now.toISOString(),
      deletedSessions: sessions.count,
      deletedPasswordResets: resets.count,
      deletedEmailVerifications: verifications.count,
      expiredHandoffs: handoffs.count,
      expiredCarts: expiredCarts.count,
      prunedWebhooks: oldWebhooks.count,
    })
  )
}

main()
  .catch((err) => {
    console.error("Erro durante limpeza periódica do banco:", err)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
