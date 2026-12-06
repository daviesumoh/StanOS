import { AboutView } from "@/components/ui/AboutView"
import { ownAbout, researchedBio, shareLevel } from "@/lib/account/about-me"
import { loadSignedInActivity } from "@/lib/account/activity"
import { normalizePhone } from "@/lib/auth/validate"
import { getStore } from "@/lib/db/memory"

export const dynamic = "force-dynamic"

export default async function YouPage() {
  const { user } = await loadSignedInActivity("/you")
  const messaging = await getStore().findUserByPhone(normalizePhone(user.profile.phone) || user.profile.phone)
  // Only the user's own words are editable; a researched bio is shown as a hint, never saved as theirs.
  return <AboutView about={messaging ? ownAbout(messaging.person_id) ?? "" : ""} hint={messaging ? researchedBio(messaging.person_id) ?? "" : ""} level={shareLevel(messaging?.id)} name={user.profile.name || ""} />
}
