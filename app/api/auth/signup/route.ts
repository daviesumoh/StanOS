import { NextResponse } from "next/server"
import { writeSessionCookie } from "@/lib/auth/cookie"
import { crossSiteProblem } from "@/lib/auth/csrf"
import { EmailTakenError, PhoneInvalidError, createAccount } from "@/lib/auth/store"
import { firstIssue, signupSchema } from "@/lib/auth/validate"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const crossSite = crossSiteProblem(request)
  if (crossSite) return crossSite
  const body = await readJson(request)
  if (!body.ok) return body.response
  const parsed = signupSchema.safeParse(body.value)
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
  // Check sessions work before creating anything: a half-made account would block a retry
  // ("An account with that email already exists").
  if (!process.env.AUTH_SECRET) {
    console.error("[signup] AUTH_SECRET is not set")
    return NextResponse.json({ error: "Sign-up is down right now. Try again soon." }, { status: 503 })
  }
  try {
    const user = await createAccount(parsed.data)
    await writeSessionCookie(user)
    return NextResponse.json({ user }, { status: 201 })
  } catch (error) {
    if (error instanceof EmailTakenError) {
      return NextResponse.json({ error: "An account with that email already exists. Log in." }, { status: 409 })
    }
    if (error instanceof PhoneInvalidError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    throw error
  }
}

async function readJson(request: Request) {
  try {
    return { ok: true as const, value: await request.json() }
  } catch {
    return { ok: false as const, response: NextResponse.json({ error: "Send the form as JSON." }, { status: 400 }) }
  }
}
