// Writes data/demo-team.json: the live demo's team network (lib/demo/team.ts) as a file.
// On a server, set STANOS_DEMO_TEAM instead; no file needed.
//
//   npm run demo:team -- --luke you@icloud.com --rohan 9055551234 --davies 6475551234 \
//     [--luke-ig luke.b] [--rohan-ig rohan.g] [--davies-ig davies.u] [--out data/demo-team.json]
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { teamNetwork, type TeamInput } from "../lib/demo/team.ts"

const args = process.argv.slice(2)
const flag = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined }
const input: TeamInput = {}
for (const k of ["luke", "rohan", "davies"] as const) {
  input[k] = flag(k)
  if (flag(`${k}-ig`)) input[`${k}_ig`] = flag(`${k}-ig`)
}
let net
try { net = teamNetwork(input) } catch (e) { console.error((e as Error).message); process.exit(1) }
const out = flag("out") ?? "data/demo-team.json"
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify(net, null, 2))
const davies = net.handles[2].handle
console.log(`Wrote ${out} (gitignored).
Add to .env:
  STANOS_NETWORK=${out}
  STANOS_SEND_ONLY_TO=${net.users.map((u) => u.phone).join(",")}
Luke texts: "I want to meet @${davies} about a collab"`)
