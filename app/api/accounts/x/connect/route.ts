import { publicAppUrl } from "@/lib/public-url"
import { cookies } from "next/headers"
import { connectProblem, linkMessagingAccount } from "@/lib/account/activity"
import { startXConnect, X_CONNECT_COOKIE, X_CONNECT_TTL } from "@/lib/account/x-connect"
import { currentUser } from "@/lib/auth/cookie"
import { connectSecret, verifyConnectToken } from "@/lib/connect-token"
import { getStore } from "@/lib/db/memory"
import { xOn } from "@/lib/x/enabled"

export async function POST(request: Request) {
  if (!xOn()) return Response.redirect(publicAppUrl("/connect?error=Connecting+X+isn%27t+available.", request.url), 303)
  const form = await request.formData()
  const token = String(form.get("token") ?? "")
  const secret = connectSecret()
  const tokenUserId = token && secret ? verifyConnectToken(token, secret) : null
  if (token && !tokenUserId) return Response.redirect(publicAppUrl("/connect?error=Your+connect+link+expired.+Please+log+in+and+try+again.", request.url), 303)
  const session = tokenUserId ? null : await currentUser()
  const owner = tokenUserId ? await getStore().findUserById(tokenUserId) : session ? await linkMessagingAccount(session) : null
  if (!owner) {
    const problem = session ? connectProblem(session) : null
    if (problem) return Response.redirect(publicAppUrl(`/connect?error=${encodeURIComponent(problem)}`, request.url), 303)
    return Response.redirect(publicAppUrl("/login?next=%2Fconnect", request.url), 303)
  }
  try {
    const connection = await startXConnect(owner.id, request.url)
    const jar = await cookies()
    jar.set(X_CONNECT_COOKIE, connection.state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/accounts/x", maxAge: X_CONNECT_TTL })
    return Response.redirect(connection.url, 303)
  } catch (error) {
    console.error("[x-connect] could not start", error instanceof Error ? error.message : error)
    return Response.redirect(publicAppUrl("/connect?error=Could+not+start+the+connection.+Please+try+again+later.", request.url), 303)
  }
}
