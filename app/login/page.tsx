import { Suspense } from "react"
import { LoginForm } from "@/components/auth/LoginForm"
import { MessagingOnboarding } from "@/components/auth/MessagingOnboarding"

export default function LoginPage() {
  return (
    <Suspense fallback={<p className="px-8 py-16 text-sm text-mute">Loading…</p>}>
      <MessagingOnboarding><LoginForm /></MessagingOnboarding>
    </Suspense>
  )
}
