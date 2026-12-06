import { NextResponse } from "next/server"
import { writeSessionCookie } from "@/lib/auth/cookie"
import { authenticate, loginProblem } from "@/lib/auth/store"
import { stanosNumber } from "@/lib/cards/cards"
import { getStore } from "@/lib/db/memory"
import { firstIssue, loginSchema } from "@/lib/auth/validate"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Send the form as JSON." }, { status: 400 })
  }
  const parsed = loginSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
  const user = await authenticate(parsed.data.email, parsed.data.password)
  if (!user) {
    // Sign-up already says when an email is taken, so naming the problem here gives nothing away.
    const problem = await loginProblem(parsed.data.email)
    if (problem === "wrong_password") return NextResponse.json({ error: "That password isn't right. Try again." }, { status: 401 })
    // Someone who signed up by text has no web password yet.
    const texted = getStore().snapshot().users.some((u) => u.email?.toLowerCase() === parsed.data.email.toLowerCase())
    return NextResponse.json({
      error: texted
        ? `You signed up by text, so there's no web password yet. Text "web login" to StanOS at ${stanosNumber().replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3")} to set one.`
        : "There's no StanOS account with that email. Check the spelling, or sign up.",
    }, { status: 401 })
  }
  await writeSessionCookie(user)
  return NextResponse.json({ user })
}
