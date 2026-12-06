import { ConnectView } from "@/components/ui/ConnectView"
import { loadSignedInActivity } from "@/lib/account/activity"
import { connectionRows } from "@/lib/account/connections"
import { normalizePhone } from "@/lib/auth/validate"
import { getStore } from "@/lib/db/memory"
import { KIND_LABEL } from "@/lib/ingest/kinds"

export const dynamic = "force-dynamic"

type Params = { saved?: string; people?: string; from?: string; offerings?: string }

export default async function ConnectPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { user } = await loadSignedInActivity("/connect")
  const params = await searchParams
  const messaging = getStore().findUserByPhone(normalizePhone(user.profile.phone) || user.profile.phone)
  return <ConnectView accounts={connectionRows(user, messaging ? getStore().listAccounts(messaging.id) : [])} saved={savedMessage(params)} />
}

function savedMessage({ saved, people, from, offerings }: Params) {
  if (saved === "x") return "Your X account is connected."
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
