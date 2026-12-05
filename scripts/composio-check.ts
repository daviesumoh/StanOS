// npm run composio:check -- link [gmail|googlecalendar]   → prints a Connect Link for you
// npm run composio:check -- verify <connected_account_id> → waits for sign-in, makes one real call
//
// One safe, read-only call through the same code StanOS uses (lib/sync/composio.ts): Gmail's
// profile and a count of messages sent this week (ids only), or the number of calendar events
// this week. Owner: the demo team's Luke user, so it matches how the server identifies him.
import { personId } from "../lib/ingest/merge.ts"
import { accountStatus, connectLink, proxyGet } from "../lib/sync/composio.ts"

const owner = personId("demo-user:luke")
const [cmd, arg = "gmail"] = process.argv.slice(2)

async function main() {
  if (cmd === "link") {
    const { url, accountId } = await connectLink(owner, arg)
    console.log(`Open this and sign in:\n${url}\n\nThen: npm run composio:check -- verify ${accountId}${arg === "googlecalendar" ? " googlecalendar" : ""}`)
    return
  }
  if (cmd === "verify") {
    const kind = process.argv[4] ?? "gmail"
    let status = ""
    for (let i = 0; i < 60; i++) {
      status = await accountStatus(arg)
      if (["ACTIVE", "FAILED", "EXPIRED", "REVOKED"].includes(status)) break
      await new Promise((r) => setTimeout(r, 2000))
    }
    console.log(`Connection ${arg}: ${status}`)
    if (status !== "ACTIVE") return
    const week = Math.floor(Date.now() / 1000) - 7 * 86400
    if (kind === "gmail") {
      const p = await proxyGet<{ emailAddress: string; messagesTotal: number }>(owner, arg, "https://gmail.googleapis.com/gmail/v1/users/me/profile")
      const sent = await proxyGet<{ messages?: unknown[]; resultSizeEstimate?: number }>(owner, arg, "https://gmail.googleapis.com/gmail/v1/users/me/messages", { q: `in:sent after:${week}`, maxResults: 100 })
      console.log(`Gmail OK: ${p.emailAddress.replace(/^(.).*(@.*)$/, "$1…$2")}, ${p.messagesTotal} messages in the mailbox, ${sent.messages?.length ?? 0} sent this week (ids only, nothing read)`)
    } else {
      const ev = await proxyGet<{ items?: unknown[] }>(owner, arg, "https://www.googleapis.com/calendar/v3/calendars/primary/events", { timeMin: new Date(week * 1000).toISOString(), singleEvents: "true", maxResults: 250 })
      console.log(`Calendar OK: ${ev.items?.length ?? 0} events since a week ago`)
    }
    return
  }
  console.log("usage: npm run composio:check -- link [gmail|googlecalendar] | verify <connected_account_id> [googlecalendar]")
}
main().catch((e) => { console.error(`Failed: ${(e as Error).message}`); process.exit(1) })
