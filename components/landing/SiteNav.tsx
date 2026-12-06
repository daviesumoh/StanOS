"use client"

import Link, { useLinkStatus } from "next/link"
import { useEffect, useState } from "react"
import { useSession } from "@/components/auth/use-session"
import { Lockup } from "@/components/brand/Mark"
import { LINQ_NUMBER_DISPLAY, LINQ_SMS } from "@/lib/linq/number"

const MENUS = [
  {
    label: "Product",
    items: [
      { href: "#intro", label: "How it works", detail: "Name who you want to meet" },
      { href: "#private", label: "In private", detail: "Each person is asked alone" },
      { href: "#after", label: "The group", detail: "After everyone says yes" },
    ],
  },
  {
    label: "The app",
    items: [
      { href: "/network", label: "Network", detail: "Your living graph" },
      { href: "/inbox?view=stan", label: "Ask StanOS", detail: "Find someone on your graph" },
      { href: "/inbox", label: "Intros", detail: "Intros in progress" },
      { href: "/inbox?view=asks", label: "Needs you", detail: "Waiting on your yes" },
      { href: "/people", label: "People", detail: "Who you can reach" },
      { href: "/connect", label: "Connect", detail: "iMessage, X, and exports" },
    ],
  },
]

export function SiteNav() {
  const [open, setOpen] = useState<string | null>(null)
  const [mobile, setMobile] = useState(false)
  const session = useSession()
  const firstName = session?.profile.name.split(" ")[0]

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(null)
        setMobile(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white pt-[env(safe-area-inset-top,0px)]">
      <div className="flex h-16 items-center gap-3 px-4 sm:gap-6 sm:px-5 md:px-8">
        <Link href="/" aria-label="StanOS" className="flex shrink-0 items-center">
          <Lockup size={30} />
        </Link>
        <nav className="hidden items-center lg:flex" onMouseLeave={() => setOpen(null)}>
          {MENUS.map((menu) => (
            <div key={menu.label} className="relative" onMouseEnter={() => setOpen(menu.label)}>
              <button
                type="button"
                aria-expanded={open === menu.label}
                onClick={() => setOpen(open === menu.label ? null : menu.label)}
                className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-[14px] font-medium text-ink-soft transition-colors duration-150 hover:text-ink"
              >
                {menu.label}
                <Chevron open={open === menu.label} />
              </button>
              <MenuPanel items={menu.items} open={open === menu.label} onPick={() => setOpen(null)} />
            </div>
          ))}
          <span className="mx-3 h-5 w-px bg-line" />
          <a href={LINQ_SMS} className="px-3 py-2 text-[14px] font-medium text-ink-soft transition-colors duration-150 hover:text-ink">
            {LINQ_NUMBER_DISPLAY}
          </a>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {session ? (
            <Link href="/onboarding" className="hidden px-2 py-2 text-[14px] font-medium text-ink-soft transition-colors duration-150 hover:text-ink lg:inline">
              {firstName}
            </Link>
          ) : (
            <Link href="/login" className="hidden px-2 py-2 text-[14px] font-medium text-ink-soft transition-colors duration-150 hover:text-ink lg:inline">
              Log in
            </Link>
          )}
          {session ? (
            <Link href="/network" prefetch={false} className="hidden items-center gap-2 rounded-full border border-line bg-white px-4 py-2 text-[14px] font-medium text-ink transition-[background-color,transform] duration-150 ease-out hover:bg-page active:scale-[0.97] lg:inline-flex">
              <OpenAppLabel />
            </Link>
          ) : null}
          <a href={LINQ_SMS} className="inline-flex h-11 items-center rounded-full bg-ink px-4 text-[14px] font-medium text-white transition-transform duration-150 ease-out active:scale-[0.98]">
            Text
          </a>
          <button
            type="button"
            aria-expanded={mobile}
            aria-label="Menu"
            onClick={() => setMobile((value) => !value)}
            className="flex size-11 items-center justify-center rounded-full border border-line lg:hidden"
          >
            <span className="flex w-3.5 flex-col gap-[3px]">
              <span className="h-px bg-ink" />
              <span className="h-px bg-ink" />
              <span className="h-px bg-ink" />
            </span>
          </button>
        </div>
      </div>
      <div className="dropdown-section lg:hidden" data-open={mobile ? "true" : "false"} inert={mobile ? undefined : true}>
        <div className="dropdown-section-inner">
          <div className="max-h-[calc(100svh-4rem-env(safe-area-inset-top,0px))] overflow-y-auto overscroll-contain border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
          {MENUS.filter((menu) => session || menu.label !== "The app").map((menu) => (
            <div key={menu.label} className="py-2">
              <p className="px-1 text-[12px] font-semibold text-faint">{menu.label}</p>
              <ul className="mt-1">
                {menu.items.map((item) => (
                  <li key={item.href}>
                    <NavLink item={item} className="block rounded-lg px-1 py-2.5" onPick={() => setMobile(false)} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="mt-2 flex gap-2">
            {session ? (
              <Link href="/network" prefetch={false} className="inline-flex h-11 items-center gap-2 rounded-full border border-line px-4 text-[14px] font-medium transition-transform duration-150 ease-out active:scale-[0.97]">
                <OpenAppLabel />
              </Link>
            ) : (
              <a href={LINQ_SMS} onClick={() => setMobile(false)} className="inline-flex h-11 items-center rounded-full border border-line px-4 text-[14px] font-medium">
                Start in Messages
              </a>
            )}
          </div>
          </div>
        </div>
      </div>
    </header>
  )
}

/** Shows progress from the moment the link is pressed until the app has loaded. */
function OpenAppLabel() {
  const { pending } = useLinkStatus()
  return <>{pending ? <span className="spinner" aria-hidden /> : null}Open app</>
}

function MenuPanel({ items, open, onPick }: { items: { href: string; label: string; detail: string }[]; open: boolean; onPick: () => void }) {
  return (
    <div className="dropdown-pop absolute left-0 top-full z-50 w-[280px] pt-2" data-open={open ? "true" : "false"} data-side="bottom" inert={open ? undefined : true}>
      <ul className="rounded-2xl border border-line bg-white p-2 shadow-[0_16px_40px_-24px_rgba(27,23,48,0.45)]">
        {items.map((item) => (
          <li key={item.href}>
            <NavLink item={item} className="block rounded-xl px-3 py-2.5 hover:bg-page" onPick={onPick} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function NavLink({
  item,
  className,
  onPick,
}: {
  item: { href: string; label: string; detail: string }
  className: string
  onPick: () => void
}) {
  const body = (
    <>
      <span className="block text-[14px] font-medium text-ink">{item.label}</span>
      <span className="mt-0.5 block text-[13px] text-mute">{item.detail}</span>
    </>
  )
  if (item.href.startsWith("/")) {
    return (
      <Link href={item.href} prefetch={false} className={className} onClick={onPick}>
        {body}
      </Link>
    )
  }
  return (
    <a href={item.href} className={className} onClick={onPick}>
      {body}
    </a>
  )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden data-open={open ? "true" : "false"} className="text-faint transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-[open=true]:rotate-180">
      <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
