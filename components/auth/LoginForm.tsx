"use client"

import { Eye, EyeOff } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useState, type FormEvent } from "react"
import { SocialButtons } from "@/components/auth/SocialButtons"
import { QuietAuth } from "@/components/auth/QuietAuth"
import { go, sendJson, type SessionResponse } from "@/components/auth/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { gateCopy, isGatedPath, safeNext } from "@/lib/auth/paths"

const SIGN_IN_ERRORS: Record<string, string> = {
  unavailable: "That sign-in isn't available right now.",
  cancelled: "Sign-in was cancelled.",
  expired: "That sign-in expired. Try again.",
  failed: "Couldn't finish signing in. Try again.",
  "email-taken": "There's already a StanOS account with that email. Log in with your password.",
  "identity-taken": "That account is already linked to a different StanOS login.",
}

export function LoginForm() {
  const router = useRouter()
  const params = useSearchParams()
  const next = safeNext(params.get("next"))
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState(SIGN_IN_ERRORS[params.get("error") ?? ""] ?? "") // a provider sign-in that failed
  const [pending, setPending] = useState(false)
  const lede = isGatedPath(next) ? gateCopy(next) : undefined

  useEffect(() => {
    router.prefetch("/onboarding")
    router.prefetch(next)
  }, [router, next])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setPending(true)
    setError("")
    const result = await sendJson<SessionResponse["user"]>("/api/auth/login", "POST", { email, password })
    if (!result.ok || !result.data.user) {
      setPending(false)
      setError(result.ok ? "That email and password don't match." : result.error)
      return
    }
    const user = result.data.user
    go(user.profile.onboarded ? next : `/onboarding?next=${encodeURIComponent(next)}`)
  }

  return (
    <QuietAuth
      title="Welcome back"
      lede={lede}
      footer={
        <>
          First time here?{" "}
          <Link href={`/signup?next=${encodeURIComponent(next)}`} className="font-medium text-ink">
            Create an account
          </Link>
        </>
      }
    >
      <SocialButtons next={next} />
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <div className="grid gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="h-11 rounded-xl border-line bg-white"
            required
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="password">Password</Label>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="h-11 rounded-xl border-line bg-white pr-11"
              required
            />
            <button
              type="button"
              aria-label={showPassword ? "Hide password" : "Show password"}
              onClick={() => setShowPassword((value) => !value)}
              className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-faint hover:text-ink"
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>
        {error ? (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" className="mt-1 bg-ink hover:bg-ink/90" disabled={pending}>
          {pending ? "Checking…" : "Log in"}
        </Button>
      </form>
    </QuietAuth>
  )
}
