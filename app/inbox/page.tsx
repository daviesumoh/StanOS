import { InboxView } from "@/components/ui/InboxView"
import { Shell } from "@/components/ui/Shell"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const requested = (await searchParams).view
  const view = requested === "asks" || requested === "paths" || requested === "stan" ? requested : "intros"
  const { activity, phone } = await loadSignedInActivity("/inbox")
  return (
    <Shell counts={activity.counts} view={view}>
      <InboxView threads={activity.threads} phone={phone} view={view} />
    </Shell>
  )
}
