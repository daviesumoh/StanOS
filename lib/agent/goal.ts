// Requests across several texts: is this text a new ask, or detail for the open one?
import type { Goal } from "@/lib/ranking/parse-request.ts"

/** A new ask names who to reach: a niche, a person, a role, or an event. */
export function isNewAsk(g: Partial<Goal>): boolean {
  return Boolean(g.criteria?.niche?.length || g.named?.length || g.event_url || g.kind === "event")
}

/** Fold a follow-up ("make it 50k+", "only on tiktok") into the open request's goal. */
export function mergeGoal(prev: Partial<Goal> | null | undefined, next: Partial<Goal>): Partial<Goal> {
  if (!prev) return next
  const criteria = { ...(prev.criteria ?? {}), ...Object.fromEntries(Object.entries(next.criteria ?? {}).filter(([, v]) => v !== undefined)) }
  const merged: Partial<Goal> = {
    ...prev,
    criteria: Object.keys(criteria).length ? criteria : undefined,
    offering_hint: next.offering_hint ?? prev.offering_hint,
    kind: prev.kind === "intro" && next.kind && next.kind !== "intro" ? next.kind : prev.kind,
  }
  delete merged.needs_clarification
  if (!isNewAsk(merged)) merged.needs_clarification = prev.needs_clarification ?? next.needs_clarification
  return merged
}
