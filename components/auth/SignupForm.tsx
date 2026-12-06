"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { PhoneField } from "@/components/auth/PhoneField"
import { SocialButtons } from "@/components/auth/SocialButtons"
import { QuietAuth } from "@/components/auth/QuietAuth"
import { go, sendJson } from "@/components/auth/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { safeNext } from "@/lib/auth/paths"
import type { PublicUser } from "@/lib/auth/types"

export function SignupForm() {
  const router = useRouter()
  const params = useSearchParams()
  const next = safeNext(params.get("next"))
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [phone, setPhone] = useState("")
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const errorRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    router.prefetch("/onboarding")
  }, [router])

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "nearest" })
  }, [error])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const problem = accountProblem({ name, email, password, confirm, phone })
    if (problem) {
      setError(problem)
      return
    }
    setPending(true)
    setError("")
    const result = await sendJson<PublicUser>("/api/auth/signup", "POST", { name, email, password, phone })
    if (!result.ok) {
      setPending(false)
      setError(result.error)
      return
    }
    go(`/onboarding?next=${encodeURIComponent(next)}`)
  }

  return (
    <QuietAuth
      title="Create your account"
      lede="Name, email, and a password. The phone number is how StanOS texts you."
      footer={
        <>
          Already have an account?{" "}
          <Link href={`/login?next=${encodeURIComponent(next)}`} className="font-medium text-ink">
            Log in
          </Link>
        </>
      }
    >
      <SocialButtons next={next} />
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <Field id="name" label="Name">
          <Input id="name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required />
        </Field>
        <Field id="email" label="Email">
          <Input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </Field>
        <Field id="password" label="Password">
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={8}
            required
          />
        </Field>
        <Field id="confirm" label="Confirm password">
          <Input
            id="confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            minLength={8}
            required
          />
        </Field>
        <Field id="phone" label="Phone">
          <PhoneField id="phone" value={phone} onChange={setPhone} />
        </Field>
        {error ? (
          <p ref={errorRef} role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" size="lg" className="mt-1 bg-ink hover:bg-ink/90" disabled={pending}>
          {pending ? "Creating…" : "Continue"}
        </Button>
      </form>
    </QuietAuth>
  )
}

function accountProblem(input: { name: string; email: string; password: string; confirm: string; phone: string }) {
  if (!input.name.trim()) return "Add your name."
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) return "Use a valid email."
  if (input.password.length < 8) return "Use at least 8 characters."
  if (input.password !== input.confirm) return "Those passwords don't match."
  if (!input.phone.trim()) return "Add the phone number StanOS should text."
  return ""
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-[12px] leading-4 text-mute">{hint}</p> : null}
    </div>
  )
}
