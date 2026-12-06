import { publicAppUrl } from "@/lib/public-url"
import { connectProblem, linkMessagingAccount } from "@/lib/account/activity"
import { disconnectProvider, isDisconnectProvider } from "@/lib/account/disconnect"
import { currentUser } from "@/lib/auth/cookie"
import { getStore } from "@/lib/db/memory"

export async function POST(request: Request) {
  const form = await request.formData()
  const provider = String(form.get("provider") ?? "")
  const back = (error: string) => {
    const url = publicAppUrl("/connect", request.url)
    url.searchParams.set("error", error)
    return Response.redirect(url, 303)
  }
  if (!isDisconnectProvider(provider)) return back("That connection can't be removed from here.")
  const session = await currentUser()
  const user = session ? await linkMessagingAccount(session) : null
  if (!user) {
    const problem = session ? connectProblem(session) : null
    if (problem) return back(problem)
    return Response.redirect(publicAppUrl("/login?next=%2Fconnect", request.url), 303)
  }
  const removed = await disconnectProvider(getStore(), user.id, provider)
  if (!removed) return back("That source is already disconnected.")
  const url = publicAppUrl("/connect", request.url)
  url.searchParams.set("saved", "disconnected")
  url.searchParams.set("from", provider)
  return Response.redirect(url, 303)
}
