import { NextResponse } from "next/server"
import { writeSessionCookie } from "@/lib/auth/cookie"
import { authenticate } from "@/lib/auth/store"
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
  if (!user) return NextResponse.json({ error: "That email and password don't match." }, { status: 401 })
  await writeSessionCookie(user)
  return NextResponse.json({ user })
}
