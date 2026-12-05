import { createHmac, timingSafeEqual } from "node:crypto"

const TEN_MINUTES = 10 * 60

export function signConnectToken(userId: string, secret: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + TEN_MINUTES
  const payload = Buffer.from(JSON.stringify({ userId, exp })).toString("base64url")
  const sig = createHmac("sha256", secret).update(payload).digest("base64url")
  return `${payload}.${sig}`
}

export function verifyConnectToken(token: string, secret: string, now = Date.now()): string | null {
  const [payload, sig] = token.split(".")
  if (!payload || !sig) return null
  const expected = createHmac("sha256", secret).update(payload).digest("base64url")
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString()) as { userId?: string; exp?: number }
    if (!parsed.userId || !parsed.exp || parsed.exp * 1000 < now) return null
    return parsed.userId
  } catch {
    return null
  }
}

export function connectSecret(): string | null {
  return process.env.CONNECT_TOKEN_SECRET || process.env.LINQ_WEBHOOK_SECRET || null
}
