import { AboutView } from "@/components/ui/AboutView"
import { aboutMe, shareLevel } from "@/lib/account/about-me"
import { loadSignedInActivity } from "@/lib/account/activity"
import { normalizePhone } from "@/lib/auth/validate"
import { getStore } from "@/lib/db/memory"

export const dynamic = "force-dynamic"

export default async function YouPage() {
  const { user } = await loadSignedInActivity("/you")
  const messaging = await getStore().findUserByPhone(normalizePhone(user.profile.phone) || user.profile.phone)
  return <AboutView about={messaging ? aboutMe(messaging.person_id) ?? "" : ""} level={shareLevel(messaging?.id)} name={user.profile.name || ""} />
}
