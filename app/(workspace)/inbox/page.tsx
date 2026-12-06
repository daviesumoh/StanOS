import { cookies } from "next/headers"
import { InboxView } from "@/components/ui/InboxView"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const requested = (await searchParams).view
  const view = requested === "asks" || requested === "stan" ? requested : "intros"
  const { activity, phone } = await loadSignedInActivity("/inbox")
  const details = (await cookies()).get("stanos_details")?.value !== "0"
  return <InboxView threads={activity.threads} phone={phone} view={view} initialDetails={details} />
}
