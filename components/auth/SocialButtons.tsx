"use client"
// "Continue with Google / GitHub / X": only the providers this server has keys for.
import { useEffect, useState } from "react"

export function SocialButtons({ next }: { next: string }) {
  const [providers, setProviders] = useState<{ id: string; label: string }[]>([])
  useEffect(() => {
    fetch("/api/auth/providers").then((r) => r.json()).then((d: { providers?: { id: string; label: string }[] }) => setProviders(d.providers ?? [])).catch(() => undefined)
  }, [])
  if (!providers.length) return null
  return (
    <div className="mb-5 grid gap-2">
      {providers.map((p) => (
        <a key={p.id} href={`/api/auth/oauth/${p.id}/start?next=${encodeURIComponent(next)}`} className="flex h-11 items-center justify-center rounded-xl border border-line bg-white text-[14px] font-medium text-ink hover:bg-zinc-50">
          Continue with {p.label}
        </a>
      ))}
      <div className="my-1 flex items-center gap-3 text-[12px] text-mute"><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
    </div>
  )
}
