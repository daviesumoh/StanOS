// The live demo's team network: Luke and Rohan are close, Rohan and Davies follow each other,
// Luke and Davies don't know each other. Luke asks to meet Davies; StanOS proposes Rohan.
// Built from iMessage handles (phone numbers or Apple ID emails), so a server can make it from
// STANOS_DEMO_TEAM alone, with no file to deploy.
import { personId } from "../ingest/merge.ts"
import { e164 } from "../ingest/util.ts"

export type TeamKey = "luke" | "rohan" | "davies"
export type TeamInput = Partial<Record<TeamKey, string>> & Partial<Record<`${TeamKey}_ig`, string>>

/** "luke=me@icloud.com,rohan=9055551234,davies=6475551234,davies_ig=davies.u" → input. */
export function parseTeam(spec: string): TeamInput {
  return Object.fromEntries(spec.split(",").map((kv) => kv.split("=").map((s) => s.trim())).filter(([k, v]) => k && v)) as TeamInput
}

/** A phone number (to E.164) or an iMessage email (lowercased). */
export function imessageHandle(raw: string | undefined): string | null {
  const v = (raw ?? "").trim()
  return v.includes("@") ? v.toLowerCase() : e164(v)
}

export function teamNetwork(input: TeamInput, now = new Date()) {
  const team = ([
    ["luke", "Luke Blommesteyn", "Builds StanOS. Hockey and basketball analytics."],
    ["rohan", "Rohan Gottipati", "Builds StanOS. Messaging and agents."],
    ["davies", "Davies Umoh", "Builds StanOS. Data and Postgres."],
  ] as const).map(([key, name, bio]) => {
    const phone = imessageHandle(input[key])
    if (!phone) throw new Error(`demo team: missing or bad handle for ${key}`)
    const ig = (input[`${key}_ig`] ?? `${key}.stanos`).replace(/^@/, "").toLowerCase()
    return { key, name, bio, city: "Toronto", phone, ig, user: personId(`demo-user:${key}`), person: personId(`demo-person:${key}`) }
  })
  const [luke, rohan, davies] = team
  const at = now.toISOString()
  const recent = new Date(now.getTime() - 3 * 86_400_000).toISOString()
  const conn = (u: typeof luke, p: typeof luke, x: Record<string, unknown>) => ({
    user_id: u.user, person_id: p.person, i_follow: true, follows_me: true, dm_count: 0, last_dm_at: null as string | null, comment_count: 0, like_count: 0,
    phone: p.phone, sources: ["manual"], updated_at: at, met_count: 0, last_met_at: null, email_count: 0, last_email_at: null, ...x,
  })
  return {
    demo_user_id: luke.user,
    people: team.map((m) => ({ id: m.person, name: m.name, bio: m.bio, city: m.city, followers: null, org: "StanOS", role: null, refreshed_at: at })),
    handles: team.map((m) => ({ platform: "instagram", handle: m.ig, person_id: m.person, url: `https://instagram.com/${m.ig}` })),
    follows: [] as { follower_id: string; followed_id: string }[],
    users: team.map((m) => ({ id: m.user, person_id: m.person, phone: m.phone, name: m.name.split(" ")[0], city: m.city, created_at: at })),
    connections: [
      conn(luke, rohan, { dm_count: 12, last_dm_at: recent }),
      conn(rohan, luke, { dm_count: 12, last_dm_at: recent }),
      conn(rohan, davies, {}),
      conn(davies, rohan, {}),
    ],
  }
}
