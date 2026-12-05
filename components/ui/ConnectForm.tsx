import Link from "next/link"
import type { ReactNode } from "react"

export function ConnectForm({ title, lede, children }: { title: string; lede: string; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-page px-6 py-16 text-ink">
      <div className="mx-auto max-w-md">
        <Link href="/connect" className="text-[14px] text-mute">
          Back to Connect
        </Link>
        <h1 className="mt-6 text-[32px] font-semibold tracking-[-0.03em]">{title}</h1>
        <p className="mt-3 text-[15px] leading-6 text-mute">{lede}</p>
        <div className="mt-8 rounded-[28px] border border-line bg-white p-6">{children}</div>
      </div>
    </main>
  )
}
