import type { ReactNode } from "react"
import Link from "next/link"
import { Mark } from "@/components/brand/Mark"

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
    <div className="relative flex min-h-dvh flex-col bg-white px-5 py-8 text-ink">
      <Ribbon />
      <div className="relative z-10 m-auto w-full max-w-[400px]">
        <div className="rounded-[28px] bg-white px-8 py-8 shadow-[0_28px_70px_-36px_rgba(27,23,48,0.45)]">
          <Link
            href="/"
            aria-label="StanOS"
            className="mx-auto flex size-11 items-center justify-center rounded-2xl border border-line bg-white"
          >
            <Mark size={26} />
          </Link>
          <h1 className="mt-5 text-center text-[22px] font-semibold tracking-[-0.03em]">{title}</h1>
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
      className="pointer-events-none fixed left-1/2 top-1/2 h-[240px] w-[160%] -translate-x-1/2 -translate-y-1/2"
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
