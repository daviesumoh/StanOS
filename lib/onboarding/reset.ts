// Testing onboarding from a team phone: "/reset" forgets you (StanOS treats your next text as a
// stranger's first), "/team" puts your team identity back. Only phones in STANOS_DEMO_TEAM.

import { cacheGet, cacheSet } from "@/lib/cache"
import type { LiveStore } from "@/lib/db/memory"
import { imessageHandle, parseTeam } from "@/lib/demo/team"
import { forgetFeedback } from "@/lib/feedback"

export const RESET = /^\s*\/(reset|fresh|forget me)\s*$/i
export const TEAM = /^\s*\/team\s*$/i

export function isTeamPhone(phone: string): boolean {
  const team = parseTeam(process.env.STANOS_DEMO_TEAM ?? "")
  return (["luke", "rohan", "davies"] as const).some((k) => imessageHandle(team[k]) === phone)
}

/** True while a team phone is testing as a stranger. */
export const testingFresh = (phone: string) => Boolean(cacheGet<boolean>("fresh", phone))

export async function resetCommand(store: LiveStore, phone: string, text: string): Promise<string | null> {
  if (!isTeamPhone(phone)) return null
  if (RESET.test(text)) {
    const u = await store.findUserByPhone(phone)
    if (u) forgetFeedback(u.id)
    await store.forgetPhone(phone)
    cacheSet("fresh", phone, true, 7 * 86_400_000)
    return "Reset. I've forgotten you: your next text starts onboarding as a new person. Text /team to be yourself again."
  }
  if (TEAM.test(text)) {
    await store.forgetPhone(phone)
    cacheSet("fresh", phone, null, 1)
    return "You're back on the team account."
  }
  return null
}
