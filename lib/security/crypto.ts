import crypto from "node:crypto"
import { getEncryptionKeyBytes } from "../env"

const SCRYPT_KEYLEN = 64
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 }

export function generateId(): string {
  return crypto.randomUUID()
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("hex")
}

export function generateReferenceCode(prefix = "PF"): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const bytes = crypto.randomBytes(6)
  let code = ""
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length]
  }
  return `${prefix}-${code}`
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex")
}

export function timingSafeStringEqual(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  if (!a || !b) return false
  const bufA = Buffer.from(a, "utf8")
  const bufB = Buffer.from(b, "utf8")
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex")
  const derived = crypto
    .scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS)
    .toString("hex")
  return `scrypt$${salt}$${derived}`
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$")
  if (parts.length !== 3 || parts[0] !== "scrypt") return false
  const [, salt, keyHex] = parts
  try {
    const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS)
    const keyBuf = Buffer.from(keyHex, "hex")
    if (derived.length !== keyBuf.length) return false
    return crypto.timingSafeEqual(derived, keyBuf)
  } catch {
    return false
  }
}

function getEncryptionKey(): Buffer {
  return getEncryptionKeyBytes()
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv)
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ])
  const tag = cipher.getAuthTag()
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(":")
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted payload format")
  }
  const [ivHex, tagHex, dataHex] = parts
  const key = getEncryptionKey()
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  )
  decipher.setAuthTag(Buffer.from(tagHex, "hex"))
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ])
  return decrypted.toString("utf8")
}

export function verifyHmacSha256(
  payload: string | Buffer,
  secret: string,
  providedSignature: string,
  prefix = "sha256="
): boolean {
  if (!secret || !providedSignature) return false
  const cleanProvided = providedSignature.startsWith(prefix)
    ? providedSignature.slice(prefix.length)
    : providedSignature
  const expected = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("hex")
  try {
    const a = Buffer.from(expected, "hex")
    const b = Buffer.from(cleanProvided, "hex")
    if (a.length !== b.length || a.length === 0) return false
    return crypto.timingSafeEqual(a, b)
  } catch {
    return false
  }
}

export function signHmacSha256(
  payload: string | Buffer,
  secret: string,
  prefix = "sha256="
): string {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("hex")
  return `${prefix}${digest}`
}
