import { cacheSet } from "@/lib/cache"
import type { LiveStore } from "@/lib/db/memory"
import { deleteAccount } from "@/lib/sync/composio"
import { forgetSources } from "@/lib/tools/network-data"

const TARGETS = {
  x: { providers: ["x"], ties: ["x_export", "x_scrape"], remote: true },
  instagram: { providers: ["import:instagram"], ties: ["ig_export"], remote: false },
  linkedin: { providers: ["import:linkedin"], ties: ["linkedin"], remote: false },
  contacts: { providers: ["import:contacts", "contacts"], ties: ["contacts", "phone_contacts"], remote: false },
  stan: { providers: ["stan"], ties: [], remote: false },
} as const

export type DisconnectProvider = keyof typeof TARGETS

export function isDisconnectProvider(value: string): value is DisconnectProvider {
  return Object.hasOwn(TARGETS, value)
}

/** Drops one connection and the people that source added. Returns false when nothing was connected. */
export async function disconnectProvider(store: LiveStore, userId: string, provider: DisconnectProvider): Promise<boolean> {
  const target = TARGETS[provider]
  const accounts = await store.listAccounts(userId)
  const rows = target.providers.flatMap((name) => {
    const row = accounts.find((account) => account.provider === name)
    return row ? [row] : []
  })
  if (!rows.length) return false
  for (const row of rows) {
    if (target.remote) await deleteAccount(row.external_id).catch(() => undefined)
    await store.revokeAccount(userId, row.provider)
  }
  if (target.ties.length) forgetSources(userId, [...target.ties])
  if (provider === "x") cacheSet("x-network", userId, null, 1)
  if (provider === "stan") cacheSet("stan-store", userId, null, 1)
  return true
}
