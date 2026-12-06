import type { AccountThread } from "@/lib/account/activity"

/** How a thread reads at a glance: needs you, moving, finished, or over. */
export type Tone = "attention" | "progress" | "done" | "closed"

export function threadTone(thread: Pick<AccountThread, "needsYes" | "status">): Tone {
  if (thread.needsYes || thread.status === "Send your message") return "attention"
  if (thread.status.startsWith("Introduction ")) return "done"
  if (/^(Not going ahead|No reply|Skipped)/.test(thread.status)) return "closed"
  return "progress"
}

export function threadStatusLabel(thread: Pick<AccountThread, "reviewing" | "needsYes" | "status">) {
  return thread.reviewing ? "Editing your message" : thread.needsYes ? "Ready to ask" : thread.status
}
