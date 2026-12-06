import { cookies } from "next/headers"
import { appOrigin, appUrl } from "@/lib/app-url"
import { writeSessionCookie } from "@/lib/auth/cookie"
import { finishOAuth, isProvider, providerOn } from "@/lib/auth/oauth"
import { oauthAccount } from "@/lib/auth/store"

export const dynamic = "force-dynamic"
const COOKIE = "stanos_oauth"

/** Back from the provider: check the state, find or create the account, sign in. */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params
  const url = new URL(request.url)
  const jar = await cookies()
  const saved = (() => { try { return JSON.parse(jar.get(COOKIE)?.value ?? "") as { p: string; state: string; v: string; next: string } } catch { return null } })()
  jar.set(COOKIE, "", { path: "/api/auth/oauth", maxAge: 0 })
  const fail = (why: string) => Response.redirect(appUrl(`/login?error=${encodeURIComponent(why)}`, request), 303)
  if (!isProvider(provider) || !providerOn(provider)) return fail("That sign-in isn't available.")
  if (url.searchParams.get("error")) return fail("Sign-in was cancelled.")
  const code = url.searchParams.get("code")
  if (!saved || saved.p !== provider || !code || url.searchParams.get("state") !== saved.state) return fail("That sign-in expired. Try again.")
  try {
    const identity = await finishOAuth(provider, code, saved.v, appOrigin(request))
    const { user } = await oauthAccount(identity)
    await writeSessionCookie(user)
    return Response.redirect(appUrl(user.profile.onboarded ? saved.next : `/onboarding?next=${encodeURIComponent(saved.next)}`, request), 303)
  } catch (error) {
    console.error(`[oauth] ${provider}: ${String(error).slice(0, 200)}`)
    return fail("Couldn't finish signing in. Try again.")
  }
}
