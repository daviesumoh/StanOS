import { ownAbout, parseAboutUpdate, setAboutMe, setShareLevel, shareLevel } from "@/lib/account/about-me"
import { connectProblem, linkMessagingAccount } from "@/lib/account/activity"
import { currentUser } from "@/lib/auth/cookie"

export const dynamic = "force-dynamic"

/** Save what StanOS tells people about you, and how much it shares (lib/account/about-me.ts). */
export async function POST(request: Request) {
  const user = await currentUser()
  if (!user) return Response.json({ error: "Log in to edit what StanOS shares." }, { status: 401 })
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: "Send it as JSON." }, { status: 400 })
  }
  const update = parseAboutUpdate(body)
  if ("error" in update) return Response.json({ error: update.error }, { status: 400 })
  const messaging = await linkMessagingAccount(user)
  if (!messaging) {
    const problem = connectProblem(user)
    return Response.json({ error: problem ?? "Add a phone number first." }, { status: problem ? 403 : 400 })
  }
  if (update.about !== undefined) setAboutMe(messaging.person_id, update.about)
  if (update.level !== undefined) setShareLevel(messaging.id, update.level)
  return Response.json({ ok: true, about: ownAbout(messaging.person_id) ?? "", level: shareLevel(messaging.id) })
}
