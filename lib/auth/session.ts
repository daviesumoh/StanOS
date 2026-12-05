import type { SessionPayload } from "@/lib/auth/session-payload"

export const SESSION_COOKIE = "stan_session"
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30

const DEV_SECRET = "stanos-dev-session-secret"

export function sessionSecret() {
  const secret = process.env.AUTH_SECRET
  if (secret) return secret
  if (process.env.NODE_ENV === "production") return null
  return DEV_SECRET
}

export async function sealSession(payload: SessionPayload, secret: string) {
  const body = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)))
  const sig = await hmac(body, secret)
  return `${body}.${sig}`
}

export async function openSession(token: string, secret: string): Promise<SessionPayload | null> {
  const dot = token.lastIndexOf(".")
  if (dot <= 0) return null
  const body = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = await hmac(body, secret)
  if (!fixedEqual(sig, expected)) return null
  try {
    const json = JSON.parse(new TextDecoder().decode(base64UrlToBytes(body))) as SessionPayload
    if (!json || typeof json.sub !== "string" || typeof json.exp !== "number") return null
    if (json.exp < Math.floor(Date.now() / 1000)) return null
    return { sub: json.sub, onboarded: Boolean(json.onboarded), exp: json.exp }
  } catch {
    return null
  }
}

async function hmac(value: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))
  return bytesToBase64Url(new Uint8Array(sig))
}

function fixedEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
}

function base64UrlToBytes(value: string) {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4))
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/") + pad)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
