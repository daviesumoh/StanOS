// Store a search vector for every person whose search text changed since the last run
// (lib/network/embed-people.ts), so search can read vectors instead of embedding everyone per query.
//
//   npm run embed-people                         # dry run: counts only, the model isn't loaded
//   npm run embed-people -- --write [--limit=500] [--model=Xenova/bge-small-en-v1.5]
//
// Needs DATABASE_URL. The model runs on this machine (lib/embed/embedder.ts): free, downloaded
// once. It must give 384 dimensions. Each batch of 32 is saved on its own, so a stop part way keeps
// what was saved and a rerun carries on. Prints counts only.

import { db } from "../lib/db/client.ts"
import { DEFAULT_MODEL, localEmbedder } from "../lib/embed/embedder.ts"
import { embedPeople } from "../lib/network/embed-people.ts"

const args = process.argv.slice(2)
const write = args.includes("--write")
const value = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const rawLimit = value("limit")
const limit = rawLimit === undefined ? undefined : Number(rawLimit)
if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) { console.error("--limit must be a whole number of at least 1"); process.exit(2) }
const model = value("model") ?? DEFAULT_MODEL
if (!/^[\w.-]+\/[\w.-]+$/.test(model)) { console.error("--model must look like owner/name"); process.exit(2) }
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is not set"); process.exit(2) }

async function main() {
  const sql = db()
  const started = Date.now()
  try {
    const s = await embedPeople(sql, localEmbedder(model), { write, limit })
    console.log(`${model}: ${s.people} people, ${s.embedded} ${write ? "embedded" : "to embed (dry run)"}, ${s.unchanged} unchanged, ${s.deferred} left for a later run, ${((Date.now() - started) / 1000).toFixed(1)} s`)
  } finally {
    await sql.end()
  }
}

main().catch((e: unknown) => {
  console.error(`embed-people stopped: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
