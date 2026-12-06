import type { ReactNode } from "react"
import Link from "next/link"
import { Lockup } from "@/components/brand/Mark"

export function QuietAuth({
  title,
  lede,
  children,
  footer,
}: {
  title: string
  lede?: string
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="relative flex min-h-dvh flex-col bg-white text-ink">
      <header className="px-5 pt-[env(safe-area-inset-top,0px)] md:px-8">
        <div className="flex h-16 items-center">
          <Link href="/" aria-label="StanOS" className="flex shrink-0 items-center">
            <Lockup size={30} />
          </Link>
        </div>
      </header>
      <Ribbon />
      <div className="relative z-10 m-auto w-full max-w-[400px] px-4 py-8 sm:px-5">
        <div className="pane-in rounded-[28px] bg-white px-5 py-7 shadow-[0_28px_70px_-36px_rgba(27,23,48,0.45)] sm:px-8 sm:py-8">
          <h1 className="text-center text-[22px] font-semibold tracking-[-0.03em]">{title}</h1>
          {lede ? <p className="mx-auto mt-2 max-w-[32ch] text-center text-[13px] leading-5 text-mute">{lede}</p> : null}
          <div className="mt-6">{children}</div>
          {footer ? <div className="mt-4 text-center text-[13px] text-mute">{footer}</div> : null}
        </div>
      </div>
    </div>
  )
}

function Ribbon() {
  return (
    <svg
      aria-hidden
      className="pointer-events-none fixed left-0 top-1/2 h-[240px] w-screen -translate-y-1/2"
      viewBox="0 0 1600 240"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="stan-ribbon" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#efeaf8" />
          <stop offset="0.42" stopColor="#c9c2f5" />
          <stop offset="0.72" stopColor="#8b7cff" />
          <stop offset="1" stopColor="#efeaf8" />
        </linearGradient>
        <linearGradient id="stan-ribbon-soft" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#f4f1fb" />
          <stop offset="0.5" stopColor="#ddd6f0" />
          <stop offset="1" stopColor="#f4f1fb" />
        </linearGradient>
      </defs>
      <path
        fill="url(#stan-ribbon-soft)"
        d="M0 128C180 48 340 48 520 128s360 80 540 0 340-80 540 0v36C1400 84 1240 84 1060 164s-360 80-540 0S180 84 0 164Z"
      />
      <path
        fill="url(#stan-ribbon)"
        d="M0 108C200 28 380 36 560 116s340 88 520 8 360-96 520 0v28C1440 60 1260 68 1080 148S740 236 560 156 200 68 0 148Z"
      />
    </svg>
  )
}
