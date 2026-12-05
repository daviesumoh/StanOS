"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import type { ReactNode } from "react"
import { go } from "@/components/auth/api"
import { useSession } from "@/components/auth/use-session"
import { Mark } from "@/components/brand/Mark"
import { formatPhone } from "@/lib/auth/validate"

const RAIL = [
  { href: "/inbox", label: "Intros", icon: InboxIcon },
  { href: "/graph", label: "Graph", icon: GraphIcon },
  { href: "/people", label: "People", icon: PeopleIcon },
  { href: "/connect", label: "Connect", icon: LinkIcon },
]

export function Shell({
  children,
  counts,
  view = "intros",
}: {
  children: ReactNode
  counts: { all: number; needsYou: number }
  view?: "intros" | "asks" | "paths" | "stan"
}) {
  const path = usePathname()
  const session = useSession()
  const name = session?.profile.name ?? ""
  const detail = session ? formatPhone(session.profile.phone) || session.email : ""

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" })
    go("/login")
  }

  return (
    <div className="flex h-screen bg-page text-ink">
      <nav className="flex w-[72px] shrink-0 flex-col items-center gap-1 px-3 py-4">
        <Link href="/" aria-label="StanOS" className="mb-4 flex h-9 w-9 items-center justify-center rounded-[12px] bg-imessage">
          <Mark size={22} tone="onViolet" />
        </Link>
        {RAIL.map((item) => {
          const active = path === item.href || path.startsWith(`${item.href}/`)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              className={`pressable flex h-10 w-10 items-center justify-center rounded-2xl ${
                active ? "bg-white text-ink shadow-[0_1px_2px_rgba(27,23,48,0.06)]" : "text-mute hover:bg-white/70 hover:text-ink"
              }`}
            >
              <Icon />
            </Link>
          )
        })}
        <div className="mt-auto flex flex-col items-center gap-3 pb-1">
          {session ? (
            <button type="button" onClick={() => void signOut()} className="text-[10px] font-medium text-mute hover:text-ink md:hidden">
              Log out
            </button>
          ) : null}
          <Link href="/" aria-label="StanOS">
            <Mark size={18} />
          </Link>
        </div>
      </nav>

      <aside className="hidden w-[220px] shrink-0 flex-col py-4 pr-2 md:flex">
        <div className="px-3 pb-4">
          <p className="truncate text-[14px] font-semibold">{name}</p>
          <p className="truncate text-[12px] text-mute">{detail}</p>
          {session ? (
            <div className="mt-2 flex items-center gap-3">
              <Link href={`/onboarding?next=${encodeURIComponent(path)}`} className="text-[12px] font-medium text-imessage">
                Profile
              </Link>
              <button type="button" onClick={() => void signOut()} className="text-[12px] font-medium text-mute hover:text-ink">
                Log out
              </button>
            </div>
          ) : null}
        </div>
        <p className="px-3 pb-1 text-[11px] font-medium text-faint">Inboxes</p>
        <InboxRow href="/inbox" label="All intros" count={counts.all} selected={path === "/inbox" && view === "intros"} />
        <InboxRow href="/inbox?view=asks" label="Needs your yes" count={counts.needsYou} selected={path === "/inbox" && view === "asks"} />
        <p className="mt-5 px-3 pb-1 text-[11px] font-medium text-faint">Direct</p>
        <Link href="/inbox?view=stan" className={`mx-1 flex items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[13px] hover:bg-white ${path === "/inbox" && view === "stan" ? "bg-white font-medium text-ink" : "text-ink-soft"}`}>
          <span className="h-2 w-2 rounded-full bg-imessage" />
          StanOS
          <span className="ml-auto text-[11px] text-faint">You</span>
        </Link>
      </aside>

      <div className="min-w-0 flex-1 py-3 pr-3">
        <div className="flex h-full min-w-0 overflow-hidden rounded-[28px] border border-line bg-white">{children}</div>
      </div>
    </div>
  )
}

function InboxRow({ href, label, count, selected }: { href: string; label: string; count?: number; selected?: boolean }) {
  return (
    <Link
      href={href}
      className={`mx-1 flex items-center rounded-xl px-2.5 py-1.5 text-left text-[13px] ${
        selected ? "bg-white font-medium text-ink" : "text-ink-soft hover:bg-white/70"
      }`}
    >
      {label}
      {count !== undefined ? <span className="ml-auto text-[12px] text-faint">{count}</span> : null}
    </Link>
  )
}

function InboxIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M4 6h16v10H7l-3 3V6z" strokeLinejoin="round" />
    </svg>
  )
}

function PeopleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19c.6-2.8 2.8-4 5.5-4s4.9 1.2 5.5 4" strokeLinecap="round" />
      <circle cx="17" cy="9" r="2.2" />
      <path d="M16.2 15c2 .3 3.5 1.4 4.3 4" strokeLinecap="round" />
    </svg>
  )
}

function GraphIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="6" cy="7" r="2.2" />
      <circle cx="17" cy="6" r="2.2" />
      <circle cx="12" cy="17" r="2.2" />
      <path d="M8 8.2 15.2 7.2M7.4 8.8l3.4 6.2M16 8.2 13.2 15" strokeLinecap="round" />
    </svg>
  )
}

function LinkIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M10 14a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.2 1.2" strokeLinecap="round" />
      <path d="M14 10a5 5 0 0 0-7.1-.1l-2 2a5 5 0 0 0 7.1 7.1l1.2-1.2" strokeLinecap="round" />
    </svg>
  )
}

export function Avatar({ name, tone }: { name: string; tone: string }) {
  const letter = name.replace(/[^A-Za-z]/g, "").slice(0, 1) || "?"
  return (
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold text-white"
      style={{ background: tone }}
    >
      {letter}
    </span>
  )
}
