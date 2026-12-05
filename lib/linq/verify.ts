import { createHmac, timingSafeEqual } from "node:crypto"

const MAX_AGE_SECONDS = 5 * 60

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "WebhookVerificationError"
  }
}

function secretBytes(secret: string): Buffer {
  const raw = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret
  return Buffer.from(raw, "base64")
}

export function signWebhook(rawBody: string, id: string, timestamp: string, secret: string): string {
  const signed = `${id}.${timestamp}.${rawBody}`
  const digest = createHmac("sha256", secretBytes(secret)).update(signed).digest("base64")
  return `v1,${digest}`
}

export function verifyWebhook(input: {
  rawBody: string
  id: string | null
  timestamp: string | null
  signature: string | null
  secret: string
  now?: number
}): void {
  const { rawBody, id, timestamp, signature, secret } = input
  if (!id || !timestamp || !signature) {
    throw new WebhookVerificationError("missing webhook signature headers")
  }
  const ts = Number(timestamp)
  if (!Number.isFinite(ts)) throw new WebhookVerificationError("bad webhook timestamp")
  const now = input.now ?? Date.now()
  if (Math.abs(now / 1000 - ts) > MAX_AGE_SECONDS) {
    throw new WebhookVerificationError("webhook timestamp is too old")
  }

  const expected = Buffer.from(signWebhook(rawBody, id, timestamp, secret).slice("v1,".length))
  const match = signature.split(" ").some((part) => {
    const [version, value] = part.split(",")
    if (version !== "v1" || !value) return false
    const got = Buffer.from(value)
    return got.length === expected.length && timingSafeEqual(got, expected)
  })
  if (!match) throw new WebhookVerificationError("webhook signature does not match")
}
