import { InboxView } from "@/components/ui/InboxView"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const requested = (await searchParams).view
  const view = requested === "asks" || requested === "stan" ? requested : "intros"
  const { activity, phone } = await loadSignedInActivity("/inbox")
  return <InboxView threads={activity.threads} phone={phone} view={view} />
}
