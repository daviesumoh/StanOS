// End-to-end demo of the backend on seed data, with no Linq account needed.
//
//   npm run demo              prints each phone's texts and what the backend did
//   npm run demo -- --json    writes demo-trace.json too (feeds the backend explainer page)
//   npm run demo -- --decline Jess says no: shows the one-hop rule (Priya decides what Alex hears)
//
// Real code paths: Rohan's gateway, reply routing, intro flow and job runner; Luke's parser,
// ranking, find_paths and drafts. Only Linq is faked: sends are captured instead of delivered.

import { writeFileSync } from "node:fs"
import seed from "@/fixtures/network.json"
import { createMemoryStore, type IntroRow } from "@/lib/db/memory"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { findPaths } from "@/lib/ranking/find-paths.ts"
import { SeedNetwork } from "@/lib/tools/network"
import type { SentMessage } from "@/lib/linq/send"

const NOW = new Date("2026-12-05T15:00:00Z")
const PHONES: Record<string, string> = Object.fromEntries(seed.users.map((u) => [u.phone, u.name]))
const ALEX = "+14165550100", PRIYA = "+14165550101", JESS = "+14165550102"

const store = createMemoryStore()
const outbox: { to: string; text: string; group?: string[] }[] = []
const send = async (to: string, text: string): Promise<SentMessage> => {
  outbox.push({ to, text })
  return { messageId: `out-${outbox.length}`, chatId: `chat-${to}` }
}
const group = async (phones: string[], text: string): Promise<SentMessage> => {
  outbox.push({ to: "group", text, group: phones })
  return { messageId: `out-${outbox.length}`, chatId: "group-1" }
}

type Step = {
  from: string
  text: string
  reply: string
  sent: { to: string; text: string }[]
  tools: { tool: string; input: unknown }[]
  intros: { friend: string | null; target: string; status: string; score: number | null }[]
  goal?: unknown
}
const steps: Step[] = []
let n = 0
const name = (id: string | null) => (id ? seed.people.find((p) => p.id === id)?.name ?? id : null)
const introView = (i: IntroRow) => ({ friend: name(i.friend_id), target: name(i.target_id) as string, status: i.status, score: i.score })

async function text(from: string, body: string) {
  const outBefore = outbox.length
  const toolsBefore = store.snapshot().toolCalls.length
  const reqsBefore = store.snapshot().requests.length
  n++
  const r = await handleInbound({
    store,
    deliveryId: `d${n}`,
    message: { eventId: `e${n}`, messageId: `in${n}`, chatId: `chat-${from}`, isGroup: false, from, text: body, sentAt: NOW.toISOString() },
    send,
    group,
    now: NOW,
  })
  const snap = store.snapshot()
  const step: Step = {
    from: PHONES[from] ?? from,
    text: body,
    reply: r.status === "replied" ? r.reply : `(${r.status})`,
    sent: outbox.slice(outBefore).map((m) => ({ to: m.to === "group" ? `group: ${m.group?.map((p) => PHONES[p] ?? p).join(", ")}` : PHONES[m.to] ?? m.to, text: m.text })),
    tools: snap.toolCalls.slice(toolsBefore).map((t) => ({ tool: t.tool, input: t.input })),
    intros: snap.intros.map(introView),
    goal: snap.requests.length > reqsBefore ? snap.requests.at(-1)?.goal : undefined,
  }
  steps.push(step)
  return step
}

function print(s: Step) {
  console.log(`\n${s.from} → StanOS: ${s.text}`)
  if (s.goal) console.log(`  parsed goal: ${JSON.stringify(s.goal, (k, v) => (k === "purpose" ? undefined : v))}`)
  for (const t of s.tools) console.log(`  tool ${t.tool} ${JSON.stringify(t.input)}`)
  for (const m of s.sent) console.log(`  StanOS → ${m.to}: ${m.text}`)
  const live = s.intros.filter((i) => i.status !== "proposed")
  if (live.length) console.log(`  intros: ${live.map((i) => `${i.friend ?? "direct"}→${i.target} ${i.status}`).join("; ")}`)
}

async function main() {
  // Alex is already set up (handles on file), as after the first-text flow.
  const alex = store.adoptUser({ phone: ALEX, personId: seed.users[0].person_id, name: "Alex", userId: seed.demo_user_id })
  store.setHandles(alex.person_id, [{ platform: "instagram", handle: "alexplans" }, { platform: "x", handle: "alexplans_x" }])

  console.log("StanOS backend demo (seed data, Linq faked)")
  print(await text(ALEX, "I want to collab with a Toronto makeup creator, 20K to 100K followers. Someone I know should intro me."))

  // What ranking saw for Jess, for the explainer.
  const jessId = "00000000-0000-4000-8000-000000000064"
  const ranked = await findPaths(
    { user_id: seed.demo_user_id, request_id: "explain", target_ids: [jessId] },
    new SeedNetwork(createMemoryStore()),
    { async insertProposed() {} },
    { now: NOW },
  )

  print(await text(ALEX, "YES"))
  print(await text(ALEX, "mention I run the Brand Deals Workshop"))
  print(await text(ALEX, "make it more casual"))
  print(await text(ALEX, "send"))
  print(await text(PRIYA, "yes"))
  if (process.argv.includes("--decline")) {
    // Jess passes: Priya hears it, Alex hears nothing until Priya says TELL.
    print(await text(JESS, "no thanks"))
    print(await text(PRIYA, "tell him"))
  } else {
    print(await text(JESS, "sure!"))
  }

  const final = store.snapshot().intros.filter((i) => i.status !== "proposed").map(introView)
  console.log(`\nfinal: ${final.map((i) => `${i.friend ?? "direct"}→${i.target} ${i.status}`).join("; ")}`)

  if (process.argv.includes("--json")) {
    writeFileSync(
      "demo-trace.json",
      JSON.stringify({ now: NOW.toISOString(), steps, ranking: ranked.paths.map((p) => ({ friend: name(p.friend_id), target: name(p.target_id), score: p.score, reason: p.reason, breakdown: p.breakdown })) }, null, 2),
    )
    console.log("wrote demo-trace.json")
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
