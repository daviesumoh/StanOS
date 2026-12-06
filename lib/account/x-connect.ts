import { randomBytes } from "node:crypto"
import { cacheGet, cacheSet } from "@/lib/cache"
import type { LiveStore } from "@/lib/db/memory"
import { publicAppUrl } from "@/lib/public-url"
import { accountStatus, connectLink, type ComposioOptions } from "@/lib/sync/composio"

import { ensureXNetworkSync } from "@/lib/sync/x-network"

const ATTEMPTS = "x-connect-attempt"
export const X_CONNECT_COOKIE = "stanos_x_connect"
export const X_CONNECT_TTL = 10 * 60
type Attempt = { userId: string; accountId: string }

/** Bind the hosted authorization to a server-resolved owner and a browser nonce. */
export async function startXConnect(userId: string, requestUrl: string, options: ComposioOptions = {}) {
  const state = randomBytes(24).toString("base64url")
  const callback = publicAppUrl("/api/accounts/x/complete", requestUrl)
  callback.searchParams.set("state", state)
  // X has no Composio-managed OAuth app. Select this project's custom X app.
  const authConfigId = options.authConfigId ?? process.env.COMPOSIO_TWITTER_AUTH_CONFIG_ID?.trim()
  const connection = await connectLink(userId, "twitter", { ...options, authConfigId }, callback.toString())
  cacheSet(ATTEMPTS, state, { userId, accountId: connection.accountId } satisfies Attempt, X_CONNECT_TTL * 1000)
  return { state, url: connection.url }
}

export async function completeXConnect(store: LiveStore, state: string, browserState: string | undefined, accountId: string | null, options: ComposioOptions = {}) {
  if (!state || state !== browserState) return false
  const attempt = cacheGet<Attempt | null>(ATTEMPTS, state)
  if (!attempt || accountId !== attempt.accountId || !await store.findUserById(attempt.userId)) return false
  if (await accountStatus(attempt.accountId, options) !== "ACTIVE") return false
  await store.upsertAccount({ userId: attempt.userId, provider: "x", externalId: attempt.accountId })
  await ensureXNetworkSync(store, attempt.userId)
  cacheSet(ATTEMPTS, state, null, 1)
  return true
}
