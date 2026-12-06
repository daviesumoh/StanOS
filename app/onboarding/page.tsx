import { Suspense } from "react"
import { redirect } from "next/navigation"
import { OnboardingForm } from "@/components/auth/OnboardingForm"
import { MessagingOnboarding } from "@/components/auth/MessagingOnboarding"
import { currentUser } from "@/lib/auth/cookie"
import { safeNext } from "@/lib/auth/paths"

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const user = await currentUser()
  const next = safeNext((await searchParams).next)
  if (!user) redirect(`/signup?next=${encodeURIComponent(next)}`)
  return (
    <Suspense fallback={null}>
      <MessagingOnboarding><OnboardingForm user={user} /></MessagingOnboarding>
    </Suspense>
  )
}
