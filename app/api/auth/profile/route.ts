import { NextResponse } from "next/server"
import { currentUser, writeSessionCookie } from "@/lib/auth/cookie"
import { EmailTakenError, PhoneInvalidError, updateProfile } from "@/lib/auth/store"
import { firstIssue, profileSchema } from "@/lib/auth/validate"

export const dynamic = "force-dynamic"

export async function PATCH(request: Request) {
  const user = await currentUser()
  if (!user) return NextResponse.json({ error: "Log in to save your profile." }, { status: 401 })
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Send the form as JSON." }, { status: 400 })
  }
  const parsed = profileSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
  try {
    const updated = await updateProfile(user.id, parsed.data)
    if (!updated) return NextResponse.json({ error: "Log in to save your profile." }, { status: 401 })
    await writeSessionCookie(updated)
    return NextResponse.json({ user: updated })
  } catch (error) {
    if (error instanceof PhoneInvalidError) return NextResponse.json({ error: error.message }, { status: 400 })
    if (error instanceof EmailTakenError) {
      return NextResponse.json({ error: "An account with that email already exists." }, { status: 409 })
    }
    throw error
  }
}
