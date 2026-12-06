import { connectProblem, linkMessagingAccount } from "@/lib/account/activity"
import { calendarLink, queueCalendarLink, syncCalendarLink } from "@/lib/account/ics-connect"
import { appUrl } from "@/lib/app-url"
import { currentUser } from "@/lib/auth/cookie"
import { getStore } from "@/lib/db/memory"

/** POST from /connect/apple: a public calendar link (iCloud, or Google/Outlook's secret .ics link). */
export async function POST(request: Request) {
  const form = await request.formData()
  const session = await currentUser()
  if (!session) return Response.redirect(appUrl("/login?next=%2Fconnect%2Fapple", request), 303)
  const owner = await linkMessagingAccount(session)
  if (!owner) {
    const problem = connectProblem(session)
    return Response.redirect(appUrl(problem ? `/connect/apple?error=${encodeURIComponent(problem)}` : "/onboarding?next=%2Fconnect", request), 303)
  }
  const link = calendarLink(String(form.get("url") ?? ""))
  if (!link) return Response.redirect(appUrl("/connect/apple?error=That+doesn%27t+look+like+a+calendar+link.+It+starts+with+webcal%3A%2F%2F+or+https%3A%2F%2F.", request), 303)
  try {
    const r = await syncCalendarLink(getStore(), owner.id, link, new Date(), fetch, [session.email, owner.email].filter((e): e is string => Boolean(e)))
    // The calendar is already read and saved; a failed resync schedule should not say otherwise.
    await queueCalendarLink(getStore(), owner.id, link, new Date()).catch(() => undefined)
    return Response.redirect(appUrl(`/connect?saved=ics&events=${r.events}&met=${r.met}`, request), 303)
  } catch {
    return Response.redirect(appUrl("/connect/apple?error=Couldn%27t+read+that+calendar.+Check+it%27s+shared+as+a+public+calendar.", request), 303)
  }
}
