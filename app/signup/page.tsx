import { Suspense } from "react"
import { SignupForm } from "@/components/auth/SignupForm"

export default function SignupPage() {
  return (
    <Suspense fallback={<p className="px-8 py-16 text-sm text-mute">Loading…</p>}>
      <SignupForm />
    </Suspense>
  )
}
