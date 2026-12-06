import { cookies } from "next/headers"
import { connectProblem, linkMessagingAccount } from "@/lib/account/activity"
import { COMPOSIO_CONNECT_COOKIE, isWebToolkit, startComposioConnect } from "@/lib/account/composio-connect"
import { appOrigin, appUrl } from "@/lib/app-url"
import { currentUser } from "@/lib/auth/cookie"
import { composioOn } from "@/lib/sync/composio"

/** POST from the Connect page: sign in to Gmail, Google Calendar or Outlook (another one is fine). */
export async function POST(request: Request) {
  const form = await request.formData()
  const toolkit = String(form.get("toolkit") ?? "")
  if (!isWebToolkit(toolkit)) return Response.redirect(appUrl("/connect?error=Unknown+connection.", request), 303)
  const session = await currentUser()
  if (!session) return Response.redirect(appUrl("/login?next=%2Fconnect", request), 303)
  if (!composioOn()) return Response.redirect(appUrl("/connect?error=Connections+aren%27t+switched+on+yet.", request), 303)
  const owner = await linkMessagingAccount(session)
  if (!owner) {
    // A number with no text thread this account can use: say how to connect it, not a silent redirect.
    const problem = connectProblem(session)
    return Response.redirect(appUrl(problem ? `/connect?error=${encodeURIComponent(problem)}` : "/onboarding?next=%2Fconnect", request), 303)
  }
  try {
    const c = await startComposioConnect(owner.id, toolkit, appOrigin(request))
    const jar = await cookies()
    jar.set(COMPOSIO_CONNECT_COOKIE, c.state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/accounts/composio", maxAge: c.ttl })
    return Response.redirect(c.url, 303)
  } catch (error) {
    console.error("[composio-connect] could not start", error instanceof Error ? error.message : error)
    return Response.redirect(appUrl("/connect?error=Couldn%27t+start+that+connection.+Try+again+in+a+minute.", request), 303)
  }
}
