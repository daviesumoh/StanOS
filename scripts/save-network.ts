// Save network files from `npm run ingest` to Postgres (DATABASE_URL), one user per file.
//
//   npm run save-network -- data/luke.json data/rohan.json
//
// Each file is saved in its own transaction: a bad file is reported and skipped, and the
// rest are still saved. Saving a file again only refreshes it.

import { readFileSync } from "node:fs"
import { db } from "../lib/db/client.ts"
import { parseImport, saveImport } from "../lib/network/save-import.ts"

const files = process.argv.slice(2)
if (!files.length) {
  console.error("usage: npm run save-network -- data/you.json [more.json ...]")
  process.exit(2)
}

async function main() {
  const sql = db()
  try {
    for (const file of files) {
      try {
        const summary = await saveImport(sql, parseImport(JSON.parse(readFileSync(file, "utf8"))))
        console.log(
          `${file}: ${summary.user_created ? "new user" : "existing user"} ${summary.user_id}; ` +
            `${summary.people_created} new people, ${summary.people_matched} already known, ` +
            `${summary.connections} connections, ${summary.follows} follows, ${summary.handles_added} new handles`,
        )
        if (summary.people_unmerged) {
          console.log(`  ${summary.people_unmerged} people match two existing people by handle or phone; each was saved under the first`)
        }
      } catch (error) {
        console.error(`${file}: not saved: ${error instanceof Error ? error.message : String(error)}`)
        process.exitCode = 1
      }
    }
  } finally {
    await sql.end()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
