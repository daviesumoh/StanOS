import { PeopleView } from "@/components/ui/PeopleView"
import { loadSignedInActivity, messagingUserFor } from "@/lib/account/activity"
import { accountNetworkGraph } from "@/lib/account/network-graph"

export const dynamic = "force-dynamic"

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  const { user, activity } = await loadSignedInActivity("/people")
  const owner = (await messagingUserFor(user)).row
  const people = owner ? accountNetworkGraph(owner, activity.people).people : activity.people
  const selected = (await searchParams).person
  return <PeopleView key={selected ?? "people"} people={people} selected={selected} />
}
