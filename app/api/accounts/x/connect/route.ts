import { appOrigin, appUrl } from "@/lib/app-url"
import { cookies } from "next/headers"
import { linkMessagingAccount } from "@/lib/account/activity"
import { startXConnect, X_CONNECT_COOKIE, X_CONNECT_TTL } from "@/lib/account/x-connect"
import { currentUser } from "@/lib/auth/cookie"
import { connectSecret, verifyConnectToken } from "@/lib/connect-token"
import { getStore } from "@/lib/db/memory"

export async function POST(request: Request) {
  const form = await request.formData()
  const token = String(form.get("token") ?? "")
  const secret = connectSecret()
  const tokenUserId = token && secret ? verifyConnectToken(token, secret) : null
  if (token && !tokenUserId) return Response.redirect(appUrl("/connect/x?error=Your+connect+link+expired.+Please+log+in+and+try+again.", request), 303)
  const session = tokenUserId ? null : await currentUser()
  const owner = tokenUserId ? getStore().findUserById(tokenUserId) : session ? await linkMessagingAccount(session) : null
  if (!owner) return Response.redirect(appUrl("/login?next=%2Fconnect%2Fx", request), 303)
  try {
    const connection = await startXConnect(owner.id, appOrigin(request))
    const jar = await cookies()
    jar.set(X_CONNECT_COOKIE, connection.state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/accounts/x", maxAge: X_CONNECT_TTL })
    return Response.redirect(connection.url, 303)
  } catch (error) {
    console.error("[x-connect] could not start", error instanceof Error ? error.message : error)
    return Response.redirect(appUrl("/connect/x?error=Could+not+start+the+connection.+Please+try+again+later.", request), 303)
  }
}
