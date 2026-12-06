import { NetworkHome } from "@/components/ui/NetworkHome"
import { graphFromNetwork, networkCards } from "@/components/ui/living-graph-data"
import { loadSignedInActivity, messagingUserFor } from "@/lib/account/activity"
import { accountNetworkGraph } from "@/lib/account/network-graph"
import { ensureXNetworkSync } from "@/lib/sync/x-network"
import { getStore } from "@/lib/db/memory"

export const dynamic = "force-dynamic"

export default async function NetworkPage() {
  const { user, activity } = await loadSignedInActivity("/network")
  const store = getStore()
  const messaging = (await messagingUserFor(user)).row
  const sync = messaging ? await ensureXNetworkSync(store, messaging.id) : undefined
  const { people, relationships } = messaging ? accountNetworkGraph(messaging, activity.people) : { people: activity.people, relationships: [] }
  const connected = Boolean(sync) || people.some((person) => person.name.trim())
  const model = sync && !people.length
    ? { nodes: [{ id: "you", name: user.profile.name || "You", cluster: -1, weight: 1.9 }], links: [], groups: [] }
    : graphFromNetwork(user.profile.name, people, activity.threads, relationships)
  const cards = networkCards(user.profile.name, model, people, activity.threads)
  return <NetworkHome connected={connected} model={model} nodes={cards.nodes} counts={cards.counts} sync={sync} />
}
