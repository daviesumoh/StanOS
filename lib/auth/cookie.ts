import { cookies } from "next/headers"
import { findAccount } from "@/lib/auth/store"
import { SESSION_COOKIE, SESSION_MAX_AGE, openSession, sealSession, sessionSecret } from "@/lib/auth/session"

export async function readSession() {
  const secret = sessionSecret()
  if (!secret) return null
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  if (!token) return null
  return openSession(token, secret)
}

export async function currentUser() {
  const session = await readSession()
  if (!session) return null
  return findAccount(session.sub)
}

export async function writeSessionCookie(user: { id: string; profile: { onboarded: boolean } }) {
  const secret = sessionSecret()
  if (!secret) throw new Error("AUTH_SECRET is not set")
  const token = await sealSession(
    {
      sub: user.id,
      onboarded: user.profile.onboarded,
      exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE,
    },
    secret,
  )
  const jar = await cookies()
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  })
}

export async function clearSessionCookie() {
  const jar = await cookies()
  jar.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  })
}
