import { cookies } from "next/headers"
import { InboxView } from "@/components/ui/InboxView"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const requested = (await searchParams).view
  const view = requested === "asks" || requested === "stan" ? requested : "intros"
  const { activity, phone } = await loadSignedInActivity("/inbox")
  const details = (await cookies()).get("stanos_details")?.value !== "0"
  // This number's text thread isn't proven to be this account's (lib/account/activity.ts).
  if (activity.connect) return <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6"><div className="empty"><p className="empty-title">Connect your number</p><p className="empty-text">{activity.connect}</p></div></div>
  return <InboxView threads={activity.threads} phone={phone} view={view} initialDetails={details} />
}
