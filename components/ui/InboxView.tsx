"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState, type FormEvent } from "react"
import type { AccountThread } from "@/lib/account/activity"
import { Avatar } from "@/components/ui/Shell"

const VIEWS = [
  { id: "intros", href: "/inbox", label: "Intros" },
  { id: "asks", href: "/inbox?view=asks", label: "Asks" },
  { id: "paths", href: "/inbox?view=paths", label: "Paths" },
] as const

export function InboxView({
  threads,
  phone,
  view,
}: {
  threads: AccountThread[]
  phone: string
  view: "intros" | "asks" | "paths" | "stan"
}) {
  const router = useRouter()
  const [picked, setPicked] = useState(threads[0]?.id ?? "")
  const [draft, setDraft] = useState("")
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const shown = threads.filter((thread) => {
    if (view === "asks") return thread.needsYes
    if (view === "paths") return Boolean(thread.path)
    if (view === "stan") return thread.name === "StanOS"
    return true
  })
  const intro = shown.find((thread) => thread.id === picked) ?? shown[0]

  useEffect(() => {
    const refresh = () => router.refresh()
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [router])

  async function sendText(text: string) {
    if (!text || pending) return
    setPending(true)
    setError("")
    const response = await fetch("/api/account/message", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    })
    setPending(false)
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      setError(data.error || "That message didn't send.")
      return
    }
    setDraft("")
    router.refresh()
  }

  function send(event: FormEvent) {
    event.preventDefault()
    void sendText(draft.trim())
  }

  return (
    <>
      <section className="flex w-[300px] shrink-0 flex-col border-r border-line">
        <header className="flex items-center gap-4 px-4 pt-4">
          {VIEWS.map((item) => (
            <Link
              key={item.id}
              href={item.href}
              className={`pb-2 text-[13px] ${view === item.id ? "border-b-2 border-imessage font-semibold" : "text-faint"}`}
            >
              {item.label}
            </Link>
          ))}
        </header>
        {shown.length === 0 ? (
          <p className="px-4 py-8 text-[13px] leading-5 text-mute">
            {view === "asks" ? "Nothing is waiting on your yes." : view === "paths" ? "No intro paths yet." : "No threads yet."}
          </p>
        ) : (
          <ul className="min-h-0 flex-1 overflow-auto">
            {shown.map((item) => {
              const selected = item.id === intro?.id
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setPicked(item.id)}
                    className={`flex w-full gap-3 px-3 py-3 text-left ${selected ? "bg-stage" : "hover:bg-page"}`}
                  >
                    <Avatar name={item.name} tone={item.tone} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="truncate text-[13px] font-semibold">{item.name}</span>
                        <span className="ml-auto shrink-0 text-[11px] text-faint">{item.time}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[12px] text-mute">{item.preview}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {intro ? (
        <>
          <section className="flex min-w-0 flex-1 flex-col">
            <header className="flex items-center gap-3 border-b border-line px-5 py-3.5">
              <Avatar name={intro.name} tone={intro.tone} />
              <div className="min-w-0">
                <p className="truncate text-[14px] font-semibold">{intro.name}</p>
                <p className="truncate text-[12px] text-mute">{intro.handle}</p>
              </div>
              <span className="ml-auto rounded-full bg-stage px-2.5 py-1 text-[11px] font-medium text-ink-soft">{intro.status}</span>
            </header>
            <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-auto bg-page/40 px-5 py-5">
              {intro.messages.map((message) => {
                const mine = message.from === "you"
                return (
                  <div key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                    <div className={`flex max-w-[420px] flex-col ${mine ? "items-end" : "items-start"}`}>
                      <p className="mb-1 px-1 text-[11px] text-faint">
                        {mine ? "You" : "StanOS"} · {message.time}
                      </p>
                      <p
                        className={`whitespace-pre-wrap px-3.5 py-2 text-[14px] leading-5 ${
                          mine ? "rounded-[18px] rounded-br-[6px] bg-imessage text-white" : "rounded-[18px] rounded-bl-[6px] bg-bubble text-ink"
                        }`}
                      >
                        {message.text}
                      </p>
                    </div>
                  </div>
                )
              })}
              {intro.needsYes ? (
                <div className="mt-1 flex gap-2">
                  <button type="button" disabled={pending} onClick={() => void sendText("YES")} className="pressable rounded-full bg-imessage px-4 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
                    Yes
                  </button>
                  <button type="button" disabled={pending} onClick={() => void sendText("NO")} className="pressable rounded-full border border-line px-4 py-1.5 text-[13px] font-medium disabled:opacity-50">
                    No
                  </button>
                </div>
              ) : null}
            </div>
            <form className="m-3 flex items-center gap-2 rounded-full border border-line bg-white px-3 py-2" onSubmit={(event) => void send(event)}>
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Write a message…"
                className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint"
              />
              <button type="submit" disabled={pending} className="pressable text-[13px] font-semibold text-imessage disabled:opacity-50">
                {pending ? "Sending…" : "Send"}
              </button>
            </form>
            {error ? <p className="px-4 pb-3 text-[12px] text-destructive">{error}</p> : null}
          </section>
          <aside className="hidden w-[280px] shrink-0 flex-col border-l border-line lg:flex">
            <div className="flex flex-col items-center px-4 py-5">
              <span className="flex h-14 w-14 items-center justify-center rounded-full text-[18px] font-semibold text-white" style={{ background: intro.tone }}>
                {intro.name.slice(0, 1)}
              </span>
              <p className="mt-3 text-[15px] font-semibold">{intro.name}</p>
              <p className="text-[12px] text-mute">{intro.handle}</p>
            </div>
            <dl className="space-y-3 px-4 text-[13px]">
              <Detail label="Path" value={intro.path} />
              <Detail label="Channel" value={intro.channel} />
              <Detail label="City" value={intro.city} />
              <Detail label="Ask" value={intro.ask} />
            </dl>
          </aside>
        </>
      ) : (
        <section className="flex min-w-0 flex-1 items-center justify-center px-8">
          <div className="max-w-[36ch] text-center">
            <p className="text-[16px] font-semibold">No messages yet</p>
            <p className="mt-2 text-[14px] leading-6 text-mute">
              Texts between {phone || "your number"} and StanOS show up here. Send one below, or from your phone.
            </p>
            <form className="mx-auto mt-5 flex max-w-sm items-center gap-2 rounded-full border border-line bg-white px-3 py-2" onSubmit={(event) => void send(event)}>
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Text StanOS…"
                className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint"
              />
              <button type="submit" disabled={pending} className="pressable text-[13px] font-semibold text-imessage disabled:opacity-50">
                {pending ? "Sending…" : "Send"}
              </button>
            </form>
            {error ? <p className="mt-3 text-[12px] text-destructive">{error}</p> : null}
          </div>
        </section>
      )}
    </>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  if (!value) return null
  return (
    <div>
      <dt className="text-[11px] text-faint">{label}</dt>
      <dd className="mt-0.5 leading-5">{value}</dd>
    </div>
  )
}
