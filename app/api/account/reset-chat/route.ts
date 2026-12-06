import { CONNECT_BY_TEXT, linkMessagingAccount, messagingUserFor } from "@/lib/account/activity"
import { currentUser } from "@/lib/auth/cookie"
import { getStore } from "@/lib/db/memory"

export const dynamic = "force-dynamic"

export async function POST() {
  const user = await currentUser()
  if (!user) return Response.json({ error: "Log in to text StanOS." }, { status: 401 })
  if ((await messagingUserFor(user)).refused) return Response.json({ error: CONNECT_BY_TEXT }, { status: 403 })
  const messaging = await linkMessagingAccount(user)
  if (!messaging) return Response.json({ ok: true, cleared: 0 })
  const cleared = await getStore().clearStanThread(messaging.id)
  return Response.json({ ok: true, cleared })
}
