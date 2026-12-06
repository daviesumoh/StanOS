import type { AccountPerson } from "@/lib/account/activity"
import { profileLink } from "@/lib/account/profile-link"
import type { Person } from "@/lib/tools/types"

/** Own imported ties plus intro participants, without copying demo people into the account. */
export function networkPeople(activity: AccountPerson[], imported: Person[]): AccountPerson[] {
  const people = new Map(activity.map((person) => [person.id, person]))
  for (const person of imported) {
    if (people.has(person.id)) {
      people.set(person.id, { ...people.get(person.id)!, direct: Boolean(person.tie) })
      continue
    }
    const handle = person.handles[0]
    const name = person.name?.trim() || (handle ? `@${handle.handle}` : "")
    if (!name) continue
    people.set(person.id, {
      id: person.id,
      direct: Boolean(person.tie),
      name,
      line: [person.role, person.org].filter(Boolean).join(" · ") || person.bio || "In your network",
      tone: "",
      city: person.city || "",
      handle: handle ? `@${handle.handle}` : "",
      platform: handle ? ({ x: "X", instagram: "Instagram", linkedin: "LinkedIn", tiktok: "TikTok" })[handle.platform] : "Contacts",
      tie: person.tie?.label || "",
      source: person.tie?.sources.join(", ") || "",
      profileUrl: handle ? profileLink(handle.platform, handle.handle) : null,
    })
  }
  return [...people.values()]
}
