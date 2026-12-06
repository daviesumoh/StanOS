import { network as seed } from "@/lib/tools/network-data"

export type KnownPerson = {
  personId: string
  name: string | null
  phone: string | null
  isUser: boolean
  userId: string | null
  handles: Array<{ platform: string; handle: string }>
}

export function fixtureUserByPhone(phone: string): KnownPerson | null {
  const user = seed.users.find((row) => row.phone === phone)
  if (!user) return null
  return fixturePerson(user.person_id)
}

export function fixturePerson(personId: string): KnownPerson | null {
  const person = seed.people.find((row) => row.id === personId)
  if (!person) return null
  const user = seed.users.find((row) => row.person_id === personId)
  const connection = seed.connections.find((row) => row.person_id === personId)
  return {
    personId,
    name: person.name?.split(/\s+/)[0] ?? null, // texts use first names; real exports have full names
    // A web sign-up's "web:" handle isn't a number StanOS may text.
    phone: user?.phone?.startsWith("web:") ? null : (user?.phone ?? connection?.phone ?? null),
    isUser: Boolean(user),
    userId: user?.id ?? null,
    handles: seed.handles
      .filter((row) => row.person_id === personId)
      .map((row) => ({ platform: row.platform, handle: row.handle })),
  }
}
