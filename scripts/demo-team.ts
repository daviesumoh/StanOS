// Writes data/demo-team.json: a small real network for a live iMessage demo with the team.
//
//   npm run demo:team -- --luke +14165550001 --rohan +14165550002 --davies you@icloud.com \
//     [--luke-ig luke.b] [--rohan-ig rohan.g] [--davies-ig davies.u]
//
// Then run the app with
//   STANOS_NETWORK=${out} STANOS_SEND_ONLY_TO=<the three numbers>
//
// The story: Luke and Rohan are close (mutual follow, recent DMs); Rohan and Davies follow each
// other; Luke and Davies don't know each other. Luke asks to meet Davies, StanOS proposes Rohan.
// Everyone StanOS texts is on the team, so no stranger is ever contacted.
import { mkdirSync, writeFileSync } from "node:fs"
import { personId } from "../lib/ingest/merge.ts"
import { e164 } from "../lib/ingest/util.ts"

const args = process.argv.slice(2)
const flag = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined }
const team = [
  { key: "luke", name: "Luke Blommesteyn", city: "Toronto", bio: "Builds StanOS. Hockey and basketball analytics." },
  { key: "rohan", name: "Rohan Gottipati", city: "Toronto", bio: "Builds StanOS. Messaging and agents." },
  { key: "davies", name: "Davies Umoh", city: "Toronto", bio: "Builds StanOS. Data and Postgres." },
].map((m) => {
  // An iMessage handle: a phone number, or the Apple ID email someone's iMessage sends from.
  const raw = (flag(m.key) ?? "").trim()
  const phone = raw.includes("@") ? raw.toLowerCase() : e164(raw)
  if (!phone) { console.error(`missing or bad --${m.key} <phone or iMessage email>`); process.exit(1) }
  return { ...m, phone, ig: (flag(`${m.key}-ig`) ?? `${m.key}.stanos`).replace(/^@/, "").toLowerCase(), user: personId(`demo-user:${m.key}`), person: personId(`demo-person:${m.key}`) }
})
const [luke, rohan, davies] = team
const at = new Date().toISOString()
const recent = new Date(Date.now() - 3 * 86_400_000).toISOString()
const conn = (u: typeof luke, p: typeof luke, x: Record<string, unknown>) => ({
  user_id: u.user, person_id: p.person, i_follow: true, follows_me: true, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0,
  phone: p.phone, sources: ["manual"], updated_at: at, met_count: 0, last_met_at: null, email_count: 0, last_email_at: null, ...x,
})
const net = {
  demo_user_id: luke.user,
  people: team.map((m) => ({ id: m.person, name: m.name, bio: m.bio, city: m.city, followers: null, org: "StanOS", role: null, refreshed_at: at })),
  handles: team.map((m) => ({ platform: "instagram", handle: m.ig, person_id: m.person, url: `https://instagram.com/${m.ig}` })),
  follows: [],
  users: team.map((m) => ({ id: m.user, person_id: m.person, phone: m.phone, name: m.name.split(" ")[0], city: m.city, created_at: at })),
  connections: [
    conn(luke, rohan, { dm_count: 12, last_dm_at: recent }),
    conn(rohan, luke, { dm_count: 12, last_dm_at: recent }),
    conn(rohan, davies, { dm_count: 0 }),
    conn(davies, rohan, { dm_count: 0 }),
  ],
}
mkdirSync("data", { recursive: true })
const out = flag("out") ?? "data/demo-team.json"
writeFileSync(out, JSON.stringify(net, null, 2))
console.log(`Wrote ${out} (gitignored).
Add to .env:
  STANOS_NETWORK=${out}
  STANOS_SEND_ONLY_TO=${team.map((m) => m.phone).join(",")}
Luke texts: "I want to meet @${davies.ig}"`)
