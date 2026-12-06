import { cookies } from "next/headers"
import { appOrigin, appUrl } from "@/lib/app-url"
import { writeSessionCookie } from "@/lib/auth/cookie"
import { finishOAuth, isProvider, providerOn } from "@/lib/auth/oauth"
import { EmailTakenError, oauthAccount } from "@/lib/auth/store"

export const dynamic = "force-dynamic"
const COOKIE = "stanos_oauth"

/** Back from the provider: check the state, find or create the account, sign in. */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params
  const url = new URL(request.url)
  const jar = await cookies()
  const saved = (() => { try { return JSON.parse(jar.get(COOKIE)?.value ?? "") as { p: string; state: string; v: string; next: string } } catch { return null } })()
  jar.set(COOKIE, "", { path: "/api/auth/oauth", maxAge: 0 })
  // Codes, not text: the login page maps them, so a crafted link can't show arbitrary words.
  const fail = (code: string) => Response.redirect(appUrl(`/login?error=${code}`, request), 303)
  if (!isProvider(provider) || !providerOn(provider)) return fail("unavailable")
  if (url.searchParams.get("error")) return fail("cancelled")
  const code = url.searchParams.get("code")
  if (!saved || saved.p !== provider || !code || url.searchParams.get("state") !== saved.state) return fail("expired")
  try {
    const identity = await finishOAuth(provider, code, saved.v, appOrigin(request))
    const { user } = await oauthAccount(identity)
    await writeSessionCookie(user)
    return Response.redirect(appUrl(user.profile.onboarded ? saved.next : `/onboarding?next=${encodeURIComponent(saved.next)}`, request), 303)
  } catch (error) {
    if (error instanceof EmailTakenError) return fail("email-taken")
    console.error(`[oauth] ${provider}: ${String(error).slice(0, 200)}`)
    return fail("failed")
  }
}
