import { NextResponse } from "next/server"
import { clearSessionCookie, readSession } from "@/lib/auth/cookie"
import { findAccount } from "@/lib/auth/store"

export const dynamic = "force-dynamic"

export async function GET() {
  const session = await readSession()
  if (!session) return NextResponse.json({ user: null })
  const user = await findAccount(session.sub)
  if (!user) {
    await clearSessionCookie()
    return NextResponse.json({ user: null })
  }
  return NextResponse.json({ user })
}
