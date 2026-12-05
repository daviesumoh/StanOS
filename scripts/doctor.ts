// npm run doctor [-- https://stanos-production.up.railway.app]
// Checks this machine's settings, tests the keys with read-only calls, and, given a URL, reads
// that server's /api/health. Prints what's missing and what to do about it.
import { health } from "../lib/health.ts"

const ok = (b: boolean) => (b ? "✅" : "❌")
async function probe(name: string, f: () => Promise<Response>): Promise<string> {
  try { const r = await f(); return `${ok(r.ok)} ${name}: HTTP ${r.status}` } catch (e) { return `❌ ${name}: ${(e as Error).message}` }
}

async function main() {
  const h = health()
  const lines = [
    "Local settings",
    `  ${ok(h.linq.api_key && h.linq.webhook_secret)} Linq key and webhook secret`,
    `  ${ok(h.apify)} APIFY_TOKEN (sign-up and target scrapes)`,
    `  ${ok(h.composio)} COMPOSIO_API_KEY ("connect google")`,
    `  ${ok(h.demo_team.members === 3)} STANOS_DEMO_TEAM (${h.demo_team.members}/3 members)`,
    `  ${ok(h.send_allowlist)} send allowlist (StanOS only texts the team)`,
    `  ${ok(h.data.writable)} data dir writable${h.data.dir_set ? "" : " (STANOS_DATA_DIR not set: ./data)"}`,
    `  · model ${h.model}, search ${h.search}, network ${h.network.people} people / ${h.network.connections} connections`,
    "Keys (read-only calls)",
  ]
  if (process.env.APIFY_TOKEN) lines.push("  " + await probe("Apify /users/me", () => fetch("https://api.apify.com/v2/users/me", { headers: { Authorization: `Bearer ${process.env.APIFY_TOKEN}` } })))
  if (process.env.COMPOSIO_API_KEY) lines.push("  " + await probe("Composio connected accounts", () => fetch("https://backend.composio.dev/api/v3.1/connected_accounts?limit=1", { headers: { "x-api-key": process.env.COMPOSIO_API_KEY! } })))
  const url = process.argv[2]
  if (url) {
    lines.push(`Server ${url}`)
    try {
      const r = await fetch(`${url.replace(/\/$/, "")}/api/health`)
      if (!r.ok) lines.push(`  ❌ /api/health → HTTP ${r.status} (not deployed yet?)`)
      else {
        const s = (await r.json()) as ReturnType<typeof health>
        if (!s.linq) {
          lines.push(`  ⚠️  /api/health says ${JSON.stringify(s)}: this server runs code from before /api/health reported features. Deploy main.`)
          console.log(lines.join("\n"))
          return
        }
        lines.push(
          `  · commit ${s.commit ?? "?"}, model ${s.model}, search ${s.search}`,
          `  ${ok(s.linq.api_key && s.linq.webhook_secret)} Linq   ${ok(s.apify)} Apify   ${ok(s.composio)} Composio   ${ok(s.cron_secret)} cron secret`,
          `  ${ok(s.demo_team.members === 3)} demo team ${s.demo_team.members}/3   ${ok(s.send_allowlist)} allowlist`,
          `  ${ok(s.data.writable && s.data.dir_set)} data dir${s.data.dir_set ? "" : ": STANOS_DATA_DIR not set, so a redeploy loses users (mount a volume)"}`,
          `  · network ${s.network.people} people, ${s.network.users} users, ${s.network.connections} connections`,
        )
        const wh = await fetch(`${url.replace(/\/$/, "")}/api/linq/webhook`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } })
        lines.push(`  ${ok(wh.status === 401)} webhook rejects unsigned calls (HTTP ${wh.status})`)
      }
    } catch (e) { lines.push(`  ❌ ${(e as Error).message}`) }
  }
  console.log(lines.join("\n"))
}
main()
