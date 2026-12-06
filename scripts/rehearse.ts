// Rehearse the demo with the real model: the stage flow through the real gateway, intro flow and
// tools, with Linq faked. Times every reply and flags what would look rough on stage.
//
//   STANOS_MODEL=openai:anthropic/claude-sonnet-5.5 OPENAI_BASE_URL=https://openrouter.ai/api/v1 \
//   OPENAI_API_KEY=… npx tsx scripts/rehearse.ts [--json out.json]
//
// Flags: a reply over 320 characters, markdown (**, #, bullets) that iMessage shows raw, a
// friend's private signal in someone else's reply (emailed, met, calendar, Gmail), more than one
// question, or a reply slower than 10 s.

const [LUKE, ROHAN, DAVIES, SAM] = ["+14165557101", "+14165557102", "+14165557103", "+14165557104"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
process.env.STANOS_SEND_ONLY_TO = [LUKE, ROHAN, DAVIES, SAM].join(",")
process.env.STANOS_PERSIST = "0"
delete process.env.STANOS_NETWORK
delete process.env.LINQ_API_KEY
delete process.env.COMPOSIO_API_KEY

type Line = { who: string; text: string; ms?: number; flags?: string[] }

async function rehearse() {
  const { writeFileSync } = await import("node:fs")
  const { createMemoryStore } = await import("@/lib/db/memory")
  const { handleInbound } = await import("@/lib/gateway/handle-inbound")
  const { runDue } = await import("@/lib/jobs/runner")
  const { network, addPerson, addConnection } = await import("@/lib/tools/network-data")
  const name = (p: string) => ({ [LUKE]: "Luke", [ROHAN]: "Rohan", [DAVIES]: "Davies", [SAM]: "Sam" } as Record<string, string>)[p] ?? p

  // The world: Davies knows Maya (a makeup artist) from his calendar; Luke texts Jo about hackathons.
  const davies = network.users.find((u) => u.phone === DAVIES)!, luke = network.users.find((u) => u.phone === LUKE)!
  addPerson({ id: "p-maya-r", name: "Maya Chen", bio: "Toronto makeup artist for brand shoots and editorial", city: "Toronto", followers: 18400, org: null, role: "Makeup artist", refreshed_at: null } as never,
    [{ platform: "instagram", handle: "mayachen.mua", person_id: "p-maya-r", url: null } as never, { platform: "email", handle: "maya@mayachenmua.com", person_id: "p-maya-r", url: null } as never])
  addConnection({ user_id: davies.id, person_id: "p-maya-r", source: "calendar", met_count: 2, last_met_at: "2026-11-28T18:00:00Z" })
  addPerson({ id: "p-jo-r", name: "Jo Park", bio: null, city: "Toronto", followers: null, org: "Shopify", role: null, refreshed_at: null } as never, [])
  addConnection({ user_id: luke.id, person_id: "p-jo-r", source: "imessage", dm_count: 220, last_dm_at: "2026-12-04T20:00:00Z", topics: ["hackathon planning", "pickup basketball"], label: "close friend" })

  const store = createMemoryStore()
  const transcript: Line[] = []
  const send = async (to: string, text: string) => { transcript.push({ who: `StanOS → ${name(to)}`, text }); return { messageId: `o${transcript.length}`, chatId: `c-${to}` } }
  const group = async (phones: string[], text: string) => { transcript.push({ who: `StanOS → group(${phones.map(name).join(", ")})`, text }); return { messageId: `g${transcript.length}`, chatId: "g1" } }
  const messenger = { send, group }
  let n = 0
  const say = async (from: string, text: string) => {
    transcript.push({ who: name(from), text })
    const id = `r${++n}`
    const t = Date.now()
    const r = await handleInbound({ store, deliveryId: id, send, group, now: new Date(), message: { eventId: id, messageId: id, chatId: `c-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
    const ms = Date.now() - t
    // handleInbound already sent the reply through `send`: annotate that line.
    const last = [...transcript].reverse().find((l) => l.who === `StanOS → ${name(from)}`)
    if (last && r.status === "replied") { last.ms = ms; last.flags = flags(r.reply, ms, from) }
    await runDue(store, messenger, new Date()).catch(() => undefined)
  }
  const flags = (reply: string, ms: number, to: string) => {
    const f: string[] = []
    if (reply.length > 320) f.push(`long (${reply.length} chars)`)
    if (/\*\*|^#+\s|^\s*[-*•]\s/m.test(reply)) f.push("markdown")
    if ((reply.match(/\?/g) ?? []).length > 1) f.push("several questions")
    if (to !== DAVIES && /\b(emailed|e-mailed|met (her|him|them)|calendar|gmail|inbox)\b/i.test(reply) && /Davies|Rohan/.test(reply)) f.push("friend's private signal?")
    if (ms > 10_000) f.push(`slow (${(ms / 1000).toFixed(1)} s)`)
    return f
  }

  // 1. A new person signs up.
  for (const t of ["hi", "Sam Rivera", "sam@example.com", "ig @samrivera", "skip"]) await say(SAM, t)
  // 2. The team signs up (handles), then Luke uses his network.
  for (const [p, h] of [[LUKE, "luke"], [ROHAN, "rohan"], [DAVIES, "davies"]] as const) await say(p, `ig @${h}.stanos x @${h}_x`)
  for (const p of [LUKE, ROHAN, DAVIES]) await say(p, "skip")
  await say(LUKE, "who have I talked to about hackathons?")
  await say(LUKE, "I need a makeup artist in Toronto for a brand shoot next week")
  await say(DAVIES, "yes") // stray: nothing is waiting on Davies yet
  await say(LUKE, "yes")
  await say(ROHAN, "yes")
  await say(DAVIES, "yes")
  await say(LUKE, "my card")

  let total = 0, flagged = 0
  for (const l of transcript) {
    const meta = l.ms != null ? `  [${(l.ms / 1000).toFixed(1)} s${l.flags?.length ? `; ${l.flags.join("; ")}` : ""}]` : ""
    if (l.flags?.length) flagged++
    if (l.ms != null) total += l.ms
    console.log(`${l.who}: ${l.text.replace(/\n/g, " / ")}${meta}`)
  }
  console.log(`\n${transcript.filter((l) => l.ms != null).length} replies, ${flagged} flagged, ${(total / 1000).toFixed(1)} s total`)
  const i = process.argv.indexOf("--json")
  if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify(transcript, null, 2))
}

rehearse().catch((e) => { console.error(e); process.exit(1) })
