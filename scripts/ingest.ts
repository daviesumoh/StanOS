// Import your own exports into a network file the demo can use.
//
//   npm run ingest -- ~/Downloads/instagram.zip ~/Downloads/Connections.csv contacts.vcf \
//     --email you@gmail.com --name "Your Name" [--phone +14165550100] [--handle instagram:you]
//     [--out data/network.json]
//
// --phone and --handle identify you, so several people's files can be merged into one graph
// (STANOS_NETWORK=data/a.json,data/b.json): a friend who has your number or follows your handle
// links to you.
//
// Accepts zips (unzipped to a temp folder), folders, or single files. Nothing leaves your
// machine. The output goes in data/, which is gitignored.

import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { parseAll } from "../lib/ingest/detect.ts"
import { mergeContacts, personId, strength } from "../lib/ingest/merge.ts"
import { toNetwork } from "../lib/ingest/network.ts"
import type { Contact, Files } from "../lib/ingest/types.ts"
import { dirFiles, e164, handle } from "../lib/ingest/util.ts"

const args = process.argv.slice(2)
const flag = (k: string) => args.flatMap((a, i) => (a === `--${k}` ? [args[i + 1]] : []))
const paths = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"))
const emails = flag("email")
const name = flag("name")[0]
const out = flag("out")[0] ?? "data/network.json"
const phone = flag("phone")[0] ? e164(flag("phone")[0]) : null
const selfHandles = flag("handle").map((h) => {
  const [platform, ...rest] = h.split(":")
  return { platform, handle: handle(rest.join(":")) }
}).filter((h) => h.platform && h.handle)
if (!paths.length) { console.error("usage: npm run ingest -- <export.zip|folder|file>... --email you@x.com --name 'You'"); process.exit(1) }

const temps: string[] = []
function open(p: string): Files {
  if (statSync(p).isDirectory()) return dirFiles(p)
  if (p.toLowerCase().endsWith(".zip")) {
    const d = mkdtempSync(join(tmpdir(), "stanos-ingest-"))
    temps.push(d)
    execFileSync("unzip", ["-qq", "-o", p, "-d", d])
    return dirFiles(d)
  }
  return { list: () => [basename(p)], read: () => readFileSync(p, "utf8") }
}

const all: Contact[] = []
try {
  for (const p of paths) {
    const { kinds, contacts } = parseAll(open(p), { selfEmails: emails, selfName: name, selfHandles })
    console.log(`${basename(p)}: ${kinds.join(", ") || "nothing recognised"} (${contacts.length} rows)`)
    all.push(...contacts)
  }
} finally {
  for (const d of temps) rmSync(d, { recursive: true, force: true }) // exports hold DMs: don't leave copies
}

const merged = mergeContacts(all, { emails, name })
const bySource = new Map<string, number>()
for (const m of merged) for (const s of m.sources) bySource.set(s, (bySource.get(s) ?? 0) + 1)
console.log(`\n${merged.length} people from ${all.length} rows. By source: ${[...bySource].map(([s, n]) => `${s} ${n}`).join(", ")}`)
console.log(`Merged on name only (worth a look): ${merged.filter((m) => m.merged_by_name).length}`)
console.log(`With a phone number (StanOS can text them): ${merged.filter((m) => m.phones.length).length}`)
console.log("\nStrongest ties:")
for (const m of merged.slice(0, 15)) {
  const bits = [m.dm_count && `${m.dm_count} DMs`, m.met_count && `met ${m.met_count}x`, m.email_count && `${m.email_count} emails`, m.i_follow && m.follows_me && "mutual"].filter(Boolean)
  console.log(`  ${(m.name ?? m.handles[0]?.handle ?? m.emails[0] ?? "?").padEnd(28)} ${strength(m).toFixed(0).padStart(4)}  ${bits.join(", ")}  [${m.sources.join(", ")}]`)
}

// One id per person, so several people's files don't collide when merged.
const userId = phone || name ? personId(`user-of:${phone ?? name}`) : "00000000-0000-4000-8000-0000000000ff"
const net = toNetwork(merged, { id: userId, name, phone, handles: selfHandles })
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify(net, null, 2))
console.log(`\nWrote ${out} (gitignored).`)
