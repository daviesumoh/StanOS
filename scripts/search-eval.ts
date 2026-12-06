// How well people search ranks the people it should find, per model, over the people in the
// database. Read-only. The cases file is kept outside the repo: it names real accounts.
//
//   npm run search-eval -- <cases.json> [--model=Xenova/bge-small-en-v1.5] [--query-prefix="..."]
//
// cases.json: [{ "query": "cs at waterloo swe at a yc startup", "expect": ["x:theaar0ndutta"] }]
// Each expected person is a platform:handle. Prints, per case, the rank of each expected person
// (search returns 10), then recall@10 and the mean reciprocal rank over all cases.

import { readFileSync } from "node:fs"
import { db } from "../lib/db/client.ts"
import { cached, DEFAULT_MODEL, localEmbedder, type Embedder } from "../lib/embed/embedder.ts"
import { semanticSearch } from "../lib/embed/search.ts"
import { peopleToEmbed } from "../lib/network/embed-people.ts"

type Case = { query: string; expect: string[] }

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith("--"))
const value = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const model = value("model") ?? DEFAULT_MODEL
const prefix = value("query-prefix") ?? ""
if (!file) { console.error("usage: npm run search-eval -- <cases.json> [--model=owner/name] [--query-prefix=...]"); process.exit(2) }
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(2) }

function readCases(path: string): Case[] {
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("cases must be a non-empty array")
  return raw.map((c, i) => {
    const ok = typeof c === "object" && c !== null && typeof c.query === "string" && c.query.trim() &&
      Array.isArray(c.expect) && c.expect.length > 0 && c.expect.every((e: unknown) => typeof e === "string" && /^[a-z]+:[\w.]+$/.test(e))
    if (!ok) throw new Error(`cases[${i}] needs a query and expect: ["platform:handle", ...]`)
    return { query: c.query as string, expect: c.expect as string[] }
  })
}

/** The same model, with a fixed instruction in front of queries only (some models are trained that way). */
function withQueryPrefix(e: Embedder, p: string, people: Set<string>): Embedder {
  if (!p) return e
  return { ...e, embed: (texts) => e.embed(texts.map((t) => (people.has(t) ? t : p + t))) }
}

async function main() {
  const cases = readCases(file!)
  const sql = db()
  try {
    const people = await peopleToEmbed(sql, model)
    const handles = await sql<{ key: string; person_id: string }[]>`select platform || ':' || handle as key, person_id from handles`
    const idOf = new Map(handles.map((h) => [h.key, h.person_id]))
    const texts = new Set(people.map((p) => p.text))
    const embedder = withQueryPrefix(cached(localEmbedder(model)), prefix, texts)
    const pool = people.map((p) => ({ id: p.id, bio: p.text })) // personText of { bio } is the text itself

    let found = 0, expected = 0, rr = 0
    for (const c of cases) {
      const hits = await semanticSearch(c.query, pool, embedder, { k: pool.length, minScore: 0 })
      const ranks = c.expect.map((key) => {
        const id = idOf.get(key)
        const r = id ? hits.findIndex((h) => h.id === id) + 1 : 0
        return { key, rank: r }
      })
      for (const { rank } of ranks) { expected++; if (rank >= 1 && rank <= 10) found++ }
      const best = Math.min(...ranks.map((r) => r.rank || Infinity))
      rr += Number.isFinite(best) ? 1 / best : 0
      console.log(`${c.query}\n  ${ranks.map((r) => `${r.key} ${r.rank ? `#${r.rank}` : "not in database"}`).join(", ")}`)
    }
    console.log(`\n${model}${prefix ? " (query prefix)" : ""}: recall@10 ${found}/${expected}, MRR ${(rr / cases.length).toFixed(3)}, ${people.length} people`)
  } finally {
    await sql.end()
  }
}

main().catch((e: unknown) => {
  console.error(`search-eval stopped: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
