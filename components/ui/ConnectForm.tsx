import Link from "next/link"
import type { ReactNode } from "react"
import { ChevronLeft } from "lucide-react"
import { Lockup } from "@/components/brand/Mark"

export function ConnectForm({ title, lede, children }: { title: string; lede: string; children: ReactNode }) {
  return (
    <main className="workspace connect-flow min-h-svh bg-page px-5 py-8 text-ink md:py-16">
      <div className="mx-auto max-w-[440px]">
        <div className="mb-10 flex items-center justify-between">
          <Lockup size={30} />
          <Link href="/connect" className="btn btn-ghost btn-sm -mr-2"><ChevronLeft />Connections</Link>
        </div>
        <h1 className="text-[22px] font-semibold tracking-[-0.022em]">{title}</h1>
        <p className="mt-1.5 text-[14px] leading-[1.55] text-mute">{lede}</p>
        <div className="card-enter mt-6 rounded-xl bg-white p-5 shadow-[var(--shadow-panel)]">{children}</div>
      </div>
    </main>
  )
}
