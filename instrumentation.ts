import type { Instrumentation } from "next"

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  // Skip strict production secret checks during `next build` static analysis/prerender
  if (process.env.NEXT_PHASE === "phase-production-build") return

  const [{ validateRuntimeEnv, getAppUrl, isProduction }, { logger }] =
    await Promise.all([import("@/lib/env"), import("@/lib/logger")])

  const report = validateRuntimeEnv()
  for (const warning of report.warnings) {
    logger.warn("Runtime env warning", { warning })
  }
  if (!report.ok) {
    for (const err of report.errors) {
      logger.error("Runtime env validation error", { error: err })
    }
    if (isProduction()) {
      throw new Error(
        `Profiza startup aborted due to invalid production environment: ${report.errors.join(
          " | "
        )}`
      )
    }
  } else {
    logger.info("Profiza runtime initialized", {
      env: process.env.NODE_ENV || "development",
      appUrl: getAppUrl(),
    })
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  err,
  request,
  context
) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { logger } = await import("@/lib/logger")
  const message = err instanceof Error ? err.message : String(err)
  const digest =
    typeof err === "object" && err !== null && "digest" in err
      ? String((err as { digest?: unknown }).digest)
      : undefined

  logger.error("Unhandled Next.js server request error", {
    message,
    digest,
    path: request.path,
    method: request.method,
    routePath: context.routePath,
    routeType: context.routeType,
  })
}
