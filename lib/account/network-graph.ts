import { network } from "@/lib/tools/network-data"
import { myNetwork, toPerson } from "@/lib/tools/stubs"
import { networkPeople } from "./network-people"
import type { AccountPerson } from "./activity"
import type { LivingLink } from "@/components/ui/living-graph-data"

/** Own ties plus public follows between those people. Never another user's private contacts. */
export function accountNetworkGraph(owner: { id: string; person_id: string }, activity: AccountPerson[]) {
  const imported = myNetwork({ userId: owner.id }, { limit: Number.MAX_SAFE_INTEGER }, Number.MAX_SAFE_INTEGER).people.filter((p) => p.id !== owner.person_id)
  const direct = new Set(imported.map((p) => p.id))
  const ids = new Set([...direct, ...activity.map((p) => p.id), owner.person_id])
  const relationships: LivingLink[] = [...direct].map((id) => ({ a: "you", b: id }))
  for (const f of network.follows) {
    if (ids.has(f.follower_id) && ids.has(f.followed_id)) relationships.push({ a: f.follower_id === owner.person_id ? "you" : f.follower_id, b: f.followed_id === owner.person_id ? "you" : f.followed_id })
  }
  // Intro participants can already be in the shared directory without a direct tie.
  const participants = network.people.filter((p) => ids.has(p.id) && !direct.has(p.id) && p.id !== owner.person_id).map(toPerson)
  return { people: networkPeople(activity, [...imported, ...participants]), relationships }
}
