import type { IntroRow } from "@/lib/db/memory"
import type { Goal } from "@/lib/ranking/parse-request.ts"

/** Audience size earns space only when the user included it in their criteria. */
export function relevantAudience(goal: Partial<Goal> | null, handles: { platform: string; followers: number | null }[]): string {
  const criteria = goal?.criteria
  if (criteria?.min_followers == null && criteria?.max_followers == null) return ""
  const handle = handles.find((item) => item.followers != null && (!criteria?.platform || item.platform === criteria.platform))
  if (!handle) return ""
  const platform = handle.platform === "x" ? "X" : handle.platform[0].toUpperCase() + handle.platform.slice(1)
  return `${handle.followers!.toLocaleString("en-US")} followers on ${platform}`
}

/** A target's private progress belongs to the intermediary until they choose to relay it. */
export function requesterIntroStatus(intro: IntroRow, friendName?: string): string {
  if (intro.friend_id && intro.friend_answer === "yes") {
    if (intro.status === "connected") return intro.chat_id ? "Introduction opened" : "Introduction shared"
    if (intro.relay === "told") return "Not going ahead this time"
    return `${friendName || "Your friend"} is handling it`
  }
  switch (intro.status) {
    case "proposed": return "Choose this introduction"
    case "reviewing": return "Review your message"
    case "approved": return "Queued to send"
    case "asking_friend": return intro.channel === "manual" || intro.channel === "x_dm" ? "Send your message" : `Waiting for ${friendName || "your friend"}`
    case "asking_target": return intro.channel === "manual" || intro.channel === "x_dm" ? "Send your message" : "Waiting for a reply"
    case "waiting_target": return "Queued"
    case "connected": return intro.chat_id ? "Introduction opened" : "Introduction shared"
    case "declined": return "Not going ahead this time"
    case "expired": return "No reply this time"
    case "skipped": return "Skipped"
  }
}

export function requesterDraft(intro: IntroRow): string {
  // Once the friend has agreed, draft contains the private ask to the target.
  return intro.friend_id && intro.friend_answer === "yes" ? "" : intro.draft ?? ""
}
