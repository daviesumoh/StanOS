import { NetworkHome } from "@/components/ui/NetworkHome"
import { demoGraph, graphFromNetwork, networkCards } from "@/components/ui/living-graph-data"
import { loadSignedInActivity } from "@/lib/account/activity"
import { connectedSourceNames, connectionRows, hasConnectedNetwork } from "@/lib/account/connections"
import { normalizePhone } from "@/lib/auth/validate"
import { getStore } from "@/lib/db/memory"

export const dynamic = "force-dynamic"

export default async function NetworkPage() {
  const { user, activity } = await loadSignedInActivity("/network")
  const store = getStore()
  const messaging = await store.findUserByPhone(normalizePhone(user.profile.phone) || user.profile.phone)
  const rows = connectionRows(user, messaging ? await store.listAccounts(messaging.id) : [])
  const connected = hasConnectedNetwork(rows)
  const model = connected
    ? graphFromNetwork(user.profile.name, activity.people, activity.threads, connectedSourceNames(rows))
    : demoGraph()
  const cards = networkCards(user.profile.name, model, activity.people, activity.threads)
  return <NetworkHome connected={connected} model={model} nodes={cards.nodes} counts={cards.counts} />
}
