import { NextResponse } from "next/server"
import { writeSessionCookie } from "@/lib/auth/cookie"
import { crossSiteProblem } from "@/lib/auth/csrf"
import { authenticate, loginProblem } from "@/lib/auth/store"
import { stanosNumber } from "@/lib/cards/cards"
import { cacheGet, cacheSet } from "@/lib/cache"
import { firstIssue, loginSchema } from "@/lib/auth/validate"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const crossSite = crossSiteProblem(request)
  if (crossSite) return crossSite
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Send the form as JSON." }, { status: 400 })
  }
  const parsed = loginSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
  // At most 10 tries per email per 15-minute window (per email only: a client can fake its
  // address). The try is counted before the slow password check, so parallel requests can't
  // all slip under the limit; a success clears it.
  const key = parsed.data.email.toLowerCase()
  const window = cacheGet<{ n: number; until: number }>("login-tries", key)
  const now = Date.now()
  const w = window && window.until > now ? window : { n: 0, until: now + 15 * 60_000 }
  if (w.n >= 10) return NextResponse.json({ error: "Too many tries. Wait 15 minutes and try again." }, { status: 429 })
  cacheSet("login-tries", key, { n: w.n + 1, until: w.until }, w.until - now)
  const user = await authenticate(parsed.data.email, parsed.data.password)
  if (user) cacheSet("login-tries", key, null, 1)
  if (!user) {
    // Sign-up already says when an email is taken, so naming the problem here gives nothing away.
    const problem = await loginProblem(parsed.data.email)
    if (problem === "wrong_password") return NextResponse.json({ error: "That password isn't right. Try again." }, { status: 401 })
    // Same answer whether or not they signed up by text, so this reveals nothing sign-up doesn't.
    return NextResponse.json({
      error: `There's no web account with that email. Check the spelling, or sign up. Signed up by texting StanOS? Text "web login" to ${stanosNumber().replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3")} to set a password.`,
    }, { status: 401 })
  }
  await writeSessionCookie(user)
  return NextResponse.json({ user })
}
