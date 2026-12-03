type LogLevel = "debug" | "info" | "warn" | "error"

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
}

const SENSITIVE_KEYS = [
  "password",
  "passwordhash",
  "token",
  "secret",
  "authorization",
  "cookie",
  "cpf",
  "access_token",
  "accesstoken",
  "apikey",
  "api_key",
  "privatekey",
  "card",
  "cvv",
]

function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value
  if (typeof value === "string") {
    return value.length > 500 ? `${value.slice(0, 500)}…` : value
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redact(item, depth + 1))
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      const lower = key.toLowerCase()
      if (SENSITIVE_KEYS.some((s) => lower.includes(s))) {
        out[key] = "[REDACTED]"
      } else {
        out[key] = redact(val, depth + 1)
      }
    }
    return out
  }
  return value
}

function shouldLog(level: LogLevel): boolean {
  const envLevel = (process.env.LOG_LEVEL?.toLowerCase() as LogLevel) || "info"
  const threshold = LEVEL_WEIGHT[envLevel] ?? LEVEL_WEIGHT.info
  return LEVEL_WEIGHT[level] >= threshold
}

function emit(level: LogLevel, message: string, meta?: Record<string, unknown>) {
  if (!shouldLog(level)) return
  if (process.env.NODE_ENV === "test" && level !== "error") return
  const entry = {
    ts: new Date().toISOString(),
    level,
    service: "profiza",
    msg: message,
    ...(meta ? { meta: redact(meta) } : {}),
  }
  const line = JSON.stringify(entry)
  if (level === "error") console.error(line)
  else if (level === "warn") console.warn(line)
  else console.log(line)
}

export const logger = {
  debug: (msg: string, meta?: Record<string, unknown>) => emit("debug", msg, meta),
  info: (msg: string, meta?: Record<string, unknown>) => emit("info", msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => emit("warn", msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => emit("error", msg, meta),
}
