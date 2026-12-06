import { NetworkHome } from "@/components/ui/NetworkHome"
import { graphFromNetwork, networkCards } from "@/components/ui/living-graph-data"
import { loadSignedInActivity } from "@/lib/account/activity"
import { networkPeople } from "@/lib/account/network-people"
import { myNetwork } from "@/lib/tools/stubs"
import { normalizePhone } from "@/lib/auth/validate"
import { getStore } from "@/lib/db/memory"

export const dynamic = "force-dynamic"

export default async function NetworkPage() {
  const { user, activity } = await loadSignedInActivity("/network")
  const store = getStore()
  const messaging = await store.findUserByPhone(normalizePhone(user.profile.phone) || user.profile.phone)
  const imported = messaging ? myNetwork({ userId: messaging.id }, { limit: 360 }, 360).people.filter((person) => person.id !== messaging.person_id) : []
  const people = networkPeople(activity.people, imported)
  const connected = people.some((person) => person.name.trim())
  const model = graphFromNetwork(user.profile.name, people, activity.threads)
  const cards = networkCards(user.profile.name, model, people, activity.threads)
  return <NetworkHome connected={connected} model={model} nodes={cards.nodes} counts={cards.counts} />
}
