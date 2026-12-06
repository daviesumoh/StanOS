import { ConnectView } from "@/components/ui/ConnectView"
import { connectProblem, loadSignedInActivity, messagingUserFor } from "@/lib/account/activity"
import { connectionRows } from "@/lib/account/connections"
import { getStore } from "@/lib/db/memory"
import { KIND_LABEL } from "@/lib/ingest/kinds"
import { ensureXNetworkSync } from "@/lib/sync/x-network"
import { composioOn } from "@/lib/sync/composio"

export const dynamic = "force-dynamic"

type Params = { saved?: string; people?: string; from?: string; offerings?: string; error?: string; welcome?: string; events?: string; met?: string }

const DISCONNECTED: Record<string, string> = { x: "X", instagram: "Instagram", linkedin: "LinkedIn", contacts: "Contacts", stan: "Your Stan store" }

export default async function ConnectPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { user } = await loadSignedInActivity("/connect")
  const params = await searchParams
  // Only a text thread this account may use (lib/account/activity.ts); else say how to connect it.
  const messaging = (await messagingUserFor(user)).row
  const error = params.error ?? (messaging ? undefined : connectProblem(user) ?? undefined)
  const sync = messaging ? await ensureXNetworkSync(getStore(), messaging.id) : undefined
  return <ConnectView accounts={connectionRows(user, messaging ? await getStore().listAccounts(messaging.id) : [], sync)} saved={savedMessage(params)} error={error} xReady={composioOn()} welcome={params.welcome === "1"} />
}

function savedMessage({ saved, people, from, offerings }: Params) {
  if (saved === "disconnected") return `${DISCONNECTED[from ?? ""] ?? "That source"} is disconnected.`
  if (saved === "x") return "Your X account is connected. StanOS will import who you follow, who follows you, and the connections between them."
  if (saved === "gmail") return "Gmail is connected. StanOS is reading who you email and will text you when it's done."
  if (saved === "googlecalendar") return "Google Calendar is connected. StanOS is reading who you meet and will text you when it's done."
  if (saved === "outlook") return "Outlook is connected. StanOS is reading who you email and meet and will text you when it's done."
  if (saved === "ics") return "Calendar added. StanOS will use its upcoming events to line up intros."
  if (saved === "stan") {
    const n = Number(offerings)
    if (offerings === undefined) return "Your store link is saved."
    return n ? `Your store link is saved. StanOS found ${n} ${n === 1 ? "offering" : "offerings"} it can mention in requests.` : "Your store link is saved. It doesn't list any products yet."
  }
  if (saved === "export") {
    const n = Number(people) || 0
    const sources = (from ?? "").split(",").map((kind) => KIND_LABEL[kind as keyof typeof KIND_LABEL]).filter(Boolean)
    return `Imported ${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}${sources.length ? ` from your ${sources.join(" and ")} export` : ""}. StanOS will use them to find introduction routes.`
  }
  return undefined
}
