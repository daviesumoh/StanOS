import type { ReactNode } from "react"
import Link from "next/link"
import { Lockup } from "@/components/brand/Mark"
import { formatPhone } from "@/lib/auth/validate"
import type { Profile } from "@/lib/auth/types"

export function AuthLayout({
  step,
  title,
  lede,
  action,
  preview,
  children,
}: {
  step: string
  title: string
  lede: string
  action?: ReactNode
  preview: Profile & { email?: string }
  children: ReactNode
}) {
  return (
    <div className="min-h-svh bg-page text-ink">
      <header className="px-5 pt-[env(safe-area-inset-top,0px)] md:px-8">
        <div className="flex h-16 items-center justify-between">
          <Link href="/" aria-label="StanOS">
            <Lockup size={30} />
          </Link>
          {action}
        </div>
      </header>
      <main className="pane-in mx-auto grid w-full max-w-6xl items-start gap-8 px-5 pb-16 md:px-8 lg:grid-cols-[minmax(0,1fr)_28rem] lg:gap-16 lg:pt-4">
        <section className="lg:sticky lg:top-8">
          <p className="text-[12px] font-medium text-faint">{step}</p>
          <h1 className="mt-2 max-w-[16ch] text-[34px] font-semibold leading-[1.05] tracking-[-0.04em] md:text-[40px]">
            {title}
          </h1>
          <p className="mt-4 max-w-[42ch] text-[15px] leading-7 text-mute">{lede}</p>
          <ProfilePreview profile={preview} />
        </section>
        <section>{children}</section>
      </main>
    </div>
  )
}

export function ProfilePreview({ profile }: { profile: Profile & { email?: string } }) {
  const name = profile.name.trim() || "Your name"
  const role = [profile.role.trim(), profile.org.trim()].filter(Boolean).join(" at ")
  const handles = (
    [
      ["Instagram", profile.socials.instagram],
      ["X", profile.socials.x],
      ["LinkedIn", profile.socials.linkedin],
      ["TikTok", profile.socials.tiktok],
    ] as const
  ).filter(([, value]) => value)
  const you = profile.name.trim().split(" ")[0] || "You"

  return (
    <div className="mt-8 max-w-md rounded-[28px] border border-line bg-white p-5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-mute">
        <span className="font-medium text-ink">{you}</span>
        <span className="h-px w-8 bg-imessage" />
        <span>A friend</span>
        <span className="h-px w-8 bg-line" />
        <span>Someone new</span>
      </div>
      <div className="mt-5 flex items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-full bg-imessage text-[15px] font-semibold text-white">
          {(profile.name.trim()[0] || "S").toUpperCase()}
        </span>
        <span className="min-w-0">
          <span className={`block truncate text-[16px] font-semibold ${profile.name.trim() ? "" : "text-faint"}`}>{name}</span>
          <span className="block truncate text-[13px] text-mute">{role || "Role and organization"}</span>
        </span>
      </div>
      <dl className="mt-5 grid gap-2 text-[13px]">
        <PreviewRow label="Email" value={profile.email} />
        <PreviewRow label="Phone" value={profile.phone ? formatPhone(profile.phone) : ""} />
        <PreviewRow label="City" value={profile.city} />
      </dl>
      <p className={`mt-4 text-[13px] leading-6 ${profile.bio.trim() ? "text-ink-soft" : "text-faint"}`}>
        {profile.bio.trim() || "A short bio shows up here as you write it."}
      </p>
      {handles.length ? (
        <ul className="mt-4 flex flex-wrap gap-2">
          {handles.map(([label, value]) => (
            <li key={label} className="rounded-full bg-stage px-2.5 py-1 text-[12px] text-ink-soft">
              {label} · {value}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-[12px] text-faint">Social profiles are optional. They make the first intro easier to find.</p>
      )}
    </div>
  )
}

function PreviewRow({ label, value }: { label: string; value?: string }) {
  return (
    <div className="flex gap-3">
      <dt className="w-14 shrink-0 text-faint">{label}</dt>
      <dd className={value ? "truncate text-ink-soft" : "text-faint"}>{value || "—"}</dd>
    </div>
  )
}
