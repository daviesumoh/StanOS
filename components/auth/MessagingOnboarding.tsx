"use client"

import { useSyncExternalStore, type ReactNode } from "react"
import { QuietAuth } from "@/components/auth/QuietAuth"
import { LINQ_NUMBER_DISPLAY, LINQ_SMS } from "@/lib/linq/number"

// Match the landing navigation's desktop breakpoint. Subscribe to viewport changes
// so rotating or resizing also removes the web forms from the mobile flow.
const DESKTOP = "(min-width: 1024px)"
function subscribe(onChange: () => void) {
  const query = window.matchMedia(DESKTOP)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
const isDesktop = () => window.matchMedia(DESKTOP).matches
const serverSnapshot = () => false

export function MessagingOnboarding({ children }: { children: ReactNode }) {
  const desktop = useSyncExternalStore(subscribe, isDesktop, serverSnapshot)
  if (desktop) return <>{children}</>

  return (
    <>
      <div className="lg:hidden">
        <QuietAuth
          title="Start with a text"
          lede="StanOS will ask for your name, email, and the profiles you'd like to share, right in your conversation. Already started? Keep going in the same thread."
        >
          <a href={LINQ_SMS} className="flex h-12 items-center justify-center rounded-full bg-ink px-5 text-[15px] font-medium text-white transition-transform duration-150 ease-out active:scale-[0.98]">
            Open Messages
          </a>
          <p className="mt-4 text-center text-[13px] text-mute">Text {LINQ_NUMBER_DISPLAY} to get started.</p>
        </QuietAuth>
      </div>
      <p className="hidden px-8 py-16 text-sm text-mute lg:block">Loading…</p>
    </>
  )
}
