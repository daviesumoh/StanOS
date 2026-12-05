import { PeopleView } from "@/components/ui/PeopleView"
import { Shell } from "@/components/ui/Shell"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  const { activity } = await loadSignedInActivity("/people")
  return (
    <Shell counts={activity.counts}>
      <PeopleView people={activity.people} selected={(await searchParams).person} />
    </Shell>
  )
}
