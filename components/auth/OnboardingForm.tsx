"use client"

import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react"
import { PhoneField } from "@/components/auth/PhoneField"
import { QuietAuth } from "@/components/auth/QuietAuth"
import { go, sendJson } from "@/components/auth/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { safeNext } from "@/lib/auth/paths"
import { emptySocials, type PublicUser, type Socials } from "@/lib/auth/types"

const SOCIALS: { id: keyof Socials; label: string; placeholder: string }[] = [
  { id: "linkedin", label: "LinkedIn profile link", placeholder: "linkedin.com/in/your-name" },
  { id: "x", label: "X username", placeholder: "@username" },
  { id: "instagram", label: "Instagram username", placeholder: "@username" },
  { id: "tiktok", label: "TikTok username", placeholder: "@username" },
]

export function OnboardingForm({ user }: { user: PublicUser }) {
  const router = useRouter()
  const params = useSearchParams()
  const next = safeNext(params.get("next"))
  const [email, setEmail] = useState(String(user.email ?? "").endsWith("@signin.stanos") ? "" : user.email)
  const [phone, setPhone] = useState(user.profile.phone)
  const [socials, setSocials] = useState<Socials>(user.profile.socials ?? emptySocials())
  const [step, setStep] = useState(user.profile.phone ? 1 : 0)
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const errorRef = useRef<HTMLParagraphElement>(null)
  const editing = user.profile.onboarded

  useEffect(() => {
    router.prefetch(next)
  }, [router, next])

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "nearest" })
  }, [error])

  async function save(body: Record<string, unknown>) {
    setPending(true)
    setError("")
    const result = await sendJson<PublicUser>("/api/auth/profile", "PATCH", body)
    if (!result.ok || !result.data.user) {
      setPending(false)
      setError(result.ok ? "Couldn't save that." : result.error)
      return null
    }
    setEmail(result.data.user.email)
    setPhone(result.data.user.profile.phone)
    setSocials(result.data.user.profile.socials)
    return result.data.user
  }

  async function savePhone(event: FormEvent) {
    event.preventDefault()
    if (!phone.trim()) {
      setError("Add the phone number StanOS should text.")
      return
    }
    const saved = await save({ email, phone })
    if (saved) {
      setPending(false)
      setStep(1)
    }
  }

  async function finish(skip: boolean) {
    const saved = await save(skip ? { onboarded: true } : { socials, onboarded: true })
    if (!saved) return
    // First time through: end on Connections, with a welcome, so calendars and email get asked.
    go(editing ? next : `/connect?welcome=1`)
  }

  if (step === 0) {
    // Just back from "Continue with X / Google / GitHub": say it worked, so this doesn't look
    // like the same page again.
    const via = params.get("via")
    const viaName = via === "x" ? "X" : via === "google" ? "Google" : via === "github" ? "GitHub" : null
    const handle = via === "x" && user.profile.socials?.x ? ` as @${user.profile.socials.x}` : ""
    return (
      <QuietAuth
        title="Almost there"
        lede="Step 1 of 2. Two details, and StanOS can start finding you intros."
        footer={<LogOut />}
      >
        {viaName ? (
          <p role="status" className="mb-4 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-[14px] font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            <span aria-hidden>✓</span> Signed in with {viaName}{handle}
          </p>
        ) : null}
        <form onSubmit={savePhone} className="grid gap-4" noValidate>
          <Field id="email" label="Email" hint="For logging in to the web app. Any email you use, like Gmail.">
            <Input id="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </Field>
          <Field id="phone" label="iMessage number" hint="The phone number StanOS texts. Use your number even if your iMessage shows an email.">
            <PhoneField id="phone" value={phone} onChange={setPhone} />
          </Field>
          {error ? <Alert innerRef={errorRef}>{error}</Alert> : null}
          <Button type="submit" size="lg" className="bg-ink hover:bg-ink/90" disabled={pending}>
            {pending ? "Saving…" : "Continue"}
          </Button>
        </form>
      </QuietAuth>
    )
  }

  return (
    <QuietAuth
      title={editing ? "Your profiles" : "Add your social profiles"}
      lede={
        editing
          ? "Save the usernames that identify you. Manage account access and imports in Connect."
          : "Step 2 of 2. Add the accounts you use so StanOS can find your people, or skip and do it later."
      }
      footer={
        editing ? (
          <button type="button" className="font-medium text-ink" disabled={pending} onClick={() => go(next)}>
            Back
          </button>
        ) : (
          <button type="button" className="font-medium text-ink" disabled={pending} onClick={() => void finish(true)}>
            Skip for now
          </button>
        )
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void finish(false)
        }}
      >
        {SOCIALS.map((social) => (
          <Field key={social.id} id={social.id} label={social.label}>
            <Input
              id={social.id}
              value={socials[social.id] ?? ""}
              placeholder={social.placeholder}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              onChange={(event) => setSocials((current) => ({ ...current, [social.id]: event.target.value }))}
            />
          </Field>
        ))}
        {error ? <Alert innerRef={errorRef}>{error}</Alert> : null}
        <Button type="submit" size="lg" className="bg-ink hover:bg-ink/90" disabled={pending}>
          {pending ? "Saving…" : editing ? "Save" : "Continue"}
        </Button>
      </form>
    </QuietAuth>
  )
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-[12px] text-mute">{hint}</p> : null}
    </div>
  )
}

function Alert({ children, innerRef }: { children: ReactNode; innerRef?: Ref<HTMLParagraphElement> }) {
  return (
    <p ref={innerRef} role="alert" className="text-[13px] text-destructive">
      {children}
    </p>
  )
}

/** Onboarding has no app shell, so it needs its own way out (e.g. signed into the wrong account). */
function LogOut() {
  return (
    <button
      type="button"
      className="font-medium text-ink"
      onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined)
        go("/login")
      }}
    >
      Not you? Log out
    </button>
  )
}
