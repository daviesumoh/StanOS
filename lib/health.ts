import { xOn } from "@/lib/x/enabled"
// What this server is running and which features are switched on: yes/no flags and counts
// only, never keys, handles or numbers. Served at /api/health and printed by `npm run doctor`.

import { accessSync, constants, existsSync, mkdirSync } from "node:fs"
import { cacheStoreStatus, dataDir, persistent } from "@/lib/cache"
import { parseTeam } from "@/lib/demo/team.ts"
import { network, networkStoreStatus } from "@/lib/tools/network-data"
import { xAccount, xConfigured, xConnected } from "@/lib/x/client"
import { xPollStats } from "@/lib/x/poll"
import { xChatReady } from "@/lib/x/chat"
import { xChatStats } from "@/lib/x/stream"
import { paidIngestOn } from "@/lib/paid"

const set = (k: string) => Boolean(process.env[k]?.trim())

export function health() {
  let writable = false
  try {
    if (!existsSync(dataDir())) mkdirSync(dataDir(), { recursive: true })
    accessSync(dataDir(), constants.W_OK)
    writable = true
  } catch { /* reported below */ }
  const team = process.env.STANOS_DEMO_TEAM ? parseTeam(process.env.STANOS_DEMO_TEAM) : {}
  return {
    status: "ok", // what Railway's health check (and Rohan's first version) reads
    ok: true,
    commit: (process.env.RAILWAY_GIT_COMMIT_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7) || null,
    linq: { api_key: set("LINQ_API_KEY"), webhook_secret: set("LINQ_WEBHOOK_SECRET") },
    cron_secret: set("CRON_SECRET"),
    apify: set("APIFY_TOKEN") && paidIngestOn(),
    composio: set("COMPOSIO_API_KEY") && paidIngestOn(),
    paid_ingest: paidIngestOn(),
    model: process.env.STANOS_MODEL || "scripted",
    search: process.env.STANOS_SEARCH || "keyword",
    demo_team: { members: (["luke", "rohan", "davies"] as const).filter((k) => team[k]).length },
    send_allowlist: set("STANOS_SEND_ONLY_TO") || set("STANOS_DEMO_TEAM"),
    data: { persistent: persistent(), dir_set: set("STANOS_DATA_DIR"), writable },
    cache: cacheStoreStatus(),
    x: { enabled: xOn(), configured: xConfigured(), connected: xConnected(), account: xAccount()?.username ?? null, linq_from: process.env.LINQ_FROM ?? null, poll: xPollStats, chat: { keys: xChatReady(), bearer: set("X_BEARER_TOKEN"), ...xChatStats } },
    network: { people: network.people.length, users: network.users.length, connections: network.connections.length, follows: network.follows.length, ...networkStoreStatus() },
  }
}
