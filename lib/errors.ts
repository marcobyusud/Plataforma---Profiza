import { NextResponse } from "next/server"
import { ZodError } from "zod"
import { logger } from "./logger"
import { isPrismaUnavailableError } from "./prisma"

export class AppError extends Error {
  public readonly statusCode: number
  public readonly code: string
  public readonly details?: unknown

  constructor(
    message: string,
    statusCode = 400,
    code = "BAD_REQUEST",
    details?: unknown
  ) {
    super(message)
    this.name = "AppError"
    this.statusCode = statusCode
    this.code = code
    this.details = details
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 400, "VALIDATION_ERROR", details)
  }
}

export class AuthError extends AppError {
  constructor(message = "Autenticação necessária.") {
    super(message, 401, "UNAUTHORIZED")
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Você não tem permissão para realizar esta ação.") {
    super(message, 403, "FORBIDDEN")
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Recurso não encontrado.") {
    super(message, 404, "NOT_FOUND")
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 409, "CONFLICT", details)
  }
}

export class RateLimitError extends AppError {
  constructor(message = "Muitas tentativas. Aguarde alguns instantes.") {
    super(message, 429, "RATE_LIMITED")
  }
}

export class DatabaseUnavailableError extends AppError {
  constructor(
    message = "Banco de dados PostgreSQL indisponível. Verifique DATABASE_URL e se o serviço PostgreSQL está em execução."
  ) {
    super(message, 503, "DATABASE_UNAVAILABLE")
  }
}

export function handleApiError(error: unknown, context?: string) {
  // Never swallow Next.js 16 internal prerender / dynamic bailout signals
  if (error && typeof error === "object") {
    const nextErr = error as { digest?: string; message?: string }
    if (
      nextErr.digest === "DYNAMIC_SERVER_USAGE" ||
      nextErr.digest === "NEXT_PRERENDER_INTERRUPTED" ||
      nextErr.digest === "BAILOUT_TO_CLIENT_SIDE_RENDERING" ||
      nextErr.message?.includes("needs to bail out of prerendering")
    ) {
      throw error
    }
  }

  if (error instanceof AppError) {
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      },
      { status: error.statusCode }
    )
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Dados inválidos enviados na requisição.",
          details: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
      },
      { status: 400 }
    )
  }

  if (isPrismaUnavailableError(error)) {
    logger.error("PostgreSQL unavailable", {
      context,
      message: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      {
        error: {
          code: "DATABASE_UNAVAILABLE",
          message:
            "Banco de dados PostgreSQL indisponível. Configure DATABASE_URL e garanta que o PostgreSQL esteja acessível.",
        },
      },
      { status: 503 }
    )
  }

  const prismaErr = error as { code?: string; meta?: { target?: unknown }; message?: string }
  if (prismaErr?.code === "P2002") {
    return NextResponse.json(
      {
        error: {
          code: "CONFLICT",
          message: "Já existe um registro com os mesmos dados únicos.",
          details: prismaErr.meta?.target,
        },
      },
      { status: 409 }
    )
  }

  if (prismaErr?.code === "P2025") {
    return NextResponse.json(
      {
        error: {
          code: "NOT_FOUND",
          message: "Registro não encontrado.",
        },
      },
      { status: 404 }
    )
  }

  if (prismaErr?.code === "P2003") {
    return NextResponse.json(
      {
        error: {
          code: "FOREIGN_KEY_CONSTRAINT",
          message: "Operação bloqueada por vínculo com outros registros.",
        },
      },
      { status: 409 }
    )
  }

  logger.error("Unhandled API error", {
    context,
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  })

  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Erro interno ao processar a solicitação.",
      },
    },
    { status: 500 }
  )
}
