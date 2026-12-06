import { PeopleView } from "@/components/ui/PeopleView"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  const { activity } = await loadSignedInActivity("/people")
  return <PeopleView people={activity.people} selected={(await searchParams).person} />
}
