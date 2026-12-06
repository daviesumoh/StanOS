import Link from "next/link"
import { Lockup } from "@/components/brand/Mark"
import { LINQ_NUMBER_DISPLAY, LINQ_SMS } from "@/lib/linq/number"
import { IntroStage } from "@/components/landing/IntroStage"
import { PairStage } from "@/components/landing/PairStage"
import { SceneStage } from "@/components/landing/SceneStage"
import { SiteNav } from "@/components/landing/SiteNav"

export function Home() {
  return (
    <div className="min-h-svh bg-page text-ink">
      <SiteNav />
      <IntroStage />
      <section className="px-2.5 py-3 md:px-4">
        <div className="flex flex-col gap-8 rounded-[30px] bg-white px-6 py-8 md:flex-row md:items-center md:justify-between md:rounded-[44px] md:px-12 md:py-10">
          <div className="max-w-[520px]">
            <h2 className="text-[28px] font-semibold leading-[1.15] tracking-[-0.03em] md:text-[40px]">Text who you want to meet.</h2>
            <p className="mt-3 max-w-[38ch] text-[16px] leading-7 text-mute">
              A friend you already know makes the introduction. Everyone says yes before anyone is put together.
            </p>
          </div>
          <a href={LINQ_SMS} className="inline-flex w-fit shrink-0 items-center gap-3 rounded-full bg-page py-2 pl-2.5 pr-5 ring-1 ring-line transition-transform duration-150 ease-out active:scale-[0.98]">
            <span className="flex h-9 items-center rounded-full bg-imessage px-3 text-[13px] font-semibold text-white">Text</span>
            <span className="text-[15px] font-semibold tracking-[-0.01em]">{LINQ_NUMBER_DISPLAY}</span>
          </a>
        </div>
      </section>
      <PairStage />
      <SceneStage />
      <footer className="mt-20 bg-white">
        <div className="mx-auto grid max-w-[1120px] items-start gap-10 px-6 py-16 text-center sm:grid-cols-2 sm:text-left md:grid-cols-[auto_1fr_1fr_1fr_1fr] md:gap-12 md:px-8 md:py-20">
          <Link href="/" aria-label="StanOS" className="mx-auto w-fit sm:mx-0">
            <Lockup size={28} />
          </Link>
          <FooterColumn title="Product" items={PAGE} />
          <FooterColumn title="The app" items={APP} />
          <FooterColumn title="Your network" items={NETWORK} />
          <div>
            <p className="text-[14px] font-semibold text-ink">Text</p>
            <a href={LINQ_SMS} className="mt-4 block text-[14px] font-medium leading-8 text-ink hover:text-teal">
              {LINQ_NUMBER_DISPLAY}
            </a>
            <p className="mx-auto max-w-[24ch] text-[14px] leading-6 text-mute sm:mx-0">The first reply asks for Instagram and X.</p>
          </div>
        </div>
        <div className="border-t border-line">
          <div className="mx-auto flex max-w-[1120px] flex-col items-center gap-1 px-6 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] text-center text-[13px] text-faint sm:flex-row sm:justify-between sm:text-left md:px-8">
            <p>Text who you want to meet.</p>
            <a href={LINQ_SMS} className="font-medium text-ink-soft hover:text-ink">
              {LINQ_NUMBER_DISPLAY}
            </a>
          </div>
        </div>
      </footer>
    </div>
  )
}

function FooterColumn({ title, items }: { title: string; items: { href: string; label: string }[] }) {
  return (
    <div>
      <p className="text-[13px] font-semibold text-ink">{title}</p>
      <ul className="mt-3 space-y-2">
        {items.map((item) => (
          <li key={item.href}>
            {item.href.startsWith("/") && !item.href.startsWith("//") ? (
              <Link href={item.href} className="text-[14px] text-ink-soft transition-colors duration-150 hover:text-ink">
                {item.label}
              </Link>
            ) : (
              <a href={item.href} className="text-[14px] text-ink-soft transition-colors duration-150 hover:text-ink">
                {item.label}
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

const PAGE = [
  { href: "#intro", label: "How it works" },
  { href: "#private", label: "In private" },
  { href: "#after", label: "The group" },
]

const APP = [
  { href: "/network", label: "Network" },
  { href: "/inbox?view=stan", label: "Ask StanOS" },
  { href: "/inbox", label: "Intros" },
  { href: "/inbox?view=asks", label: "Needs you" },
  { href: "/people", label: "People" },
  { href: "/connect", label: "Connect" },
]

const NETWORK = [
  { href: LINQ_SMS, label: "iMessage" },
  { href: "/connect", label: "X, Instagram, LinkedIn, contacts" },
]
