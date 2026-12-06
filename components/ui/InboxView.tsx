"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowUp, BriefcaseBusiness, CalendarDays, Check, ChevronLeft, ChevronRight, Copy, Handshake, Inbox, Map as MapIcon, PanelRight, UserRound, Waypoints } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition, type FormEvent, type RefObject } from "react"
import type { AccountMessage, AccountThread } from "@/lib/account/activity"
import { threadStatusLabel, threadTone } from "@/lib/account/thread-tone"
import { Mark } from "@/components/brand/Mark"
import { Avatar, EmptyState, SearchField, StatusBadge, useListKeys, type Tone } from "@/components/ui/workspace"

const DETAILS_COOKIE = "stanos_details"

export function InboxView({
  threads,
  phone,
  view,
  initialDetails = true,
}: {
  threads: AccountThread[]
  phone: string
  view: "intros" | "asks" | "stan"
  initialDetails?: boolean
}) {
  const router = useRouter()
  const scroller = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState(threads[0]?.id ?? "")
  const [showList, setShowList] = useState(false)
  const [query, setQuery] = useState("")
  const [draft, setDraft] = useState("")
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const [copiedId, setCopiedId] = useState("")
  const [details, setDetails] = useState(initialDetails)
  const [sheet, setSheet] = useState(false)
  const wide = useWideScreen()
  const [motion, setMotion] = useState(false)
  const [outgoing, setOutgoing] = useState("")
  const [outgoingFor, setOutgoingFor] = useState("")
  const [refreshing, startRefresh] = useTransition()
  const shown = threads.filter((thread) => {
    if (view === "asks") return thread.needsYes
    if (view === "stan") return !thread.personId
    return Boolean(thread.personId)
  }).filter((thread) => {
    const needle = query.trim().toLowerCase()
    if (!needle) return true
    return `${thread.name} ${thread.preview} ${thread.handle}`.toLowerCase().includes(needle)
  })
  const intro = shown.find((thread) => thread.id === picked) ?? shown[0]
  const sendYourself = intro?.channel.toLowerCase().includes("send yourself") ?? false
  const hasRail = Boolean(intro?.personId)

  const pick = useCallback((id: string) => {
    setPicked(id)
    setShowList(false)
    setError("")
    // On a phone the list disappears, so move focus to the thread instead of dropping it on <body>.
    if (window.matchMedia("(max-width: 767px)").matches) requestAnimationFrame(() => document.querySelector<HTMLElement>(".detail-title")?.focus())
  }, [])
  const backToListNow = useCallback((id: string | undefined) => {
    setShowList(true)
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id ?? "")}"]`)?.focus())
  }, [])
  useListKeys({ ids: view === "stan" ? [] : shown.map((thread) => thread.id), current: intro?.id, onPick: pick, searchRef })

  // The saved panel state arrives with the server render, so the panel is right on the first paint; motion starts after it.
  useEffect(() => {
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setMotion(true)))
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    if (!pending && !refreshing) setOutgoing("")
  }, [pending, refreshing])

  function toggleDetails() {
    const next = !details
    setDetails(next)
    document.cookie = `${DETAILS_COOKIE}=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`
  }

  async function copyMessage() {
    if (!intro?.ask) return
    try {
      await navigator.clipboard.writeText(intro.ask)
      setCopiedId(intro.id)
    } catch {
      setError("Couldn't copy the message. You can select and copy the text above.")
    }
  }

  // Replies, approvals and status changes arrive outside this page, so keep the thread current while it is open.
  const pendingRef = useRef(false)
  pendingRef.current = pending
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden && !pendingRef.current) router.refresh()
    }, 15000)
    return () => window.clearInterval(timer)
  }, [router])

  useEffect(() => {
    let hiddenAt = 0
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now()
        return
      }
      if (hiddenAt && Date.now() - hiddenAt > 1500) router.refresh()
      hiddenAt = 0
    }
    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  }, [router])

  useLayoutEffect(() => {
    const node = scroller.current
    if (!node) return
    node.scrollTop = node.scrollHeight
  }, [intro?.id, intro?.messages.length, outgoing, pending])

  async function sendText(text: string, scoped = true) {
    if (!text || pending) return
    setPending(true)
    setError("")
    setOutgoing(text)
    setOutgoingFor(intro?.id ?? "")
    try {
      const response = await fetch("/api/account/message", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, ...(scoped && intro?.needsYes ? { introId: intro.id, expectedReviewing: intro.reviewing, expectedDraft: intro.ask } : {}) }),
      })
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error || "That message didn't send.")
        if (response.status === 409) router.refresh()
        return
      }
      setDraft("")
      // A first message from the welcome screen lands in the Ask StanOS thread, so go there to see it.
      if (!intro && view !== "stan") router.push("/inbox?view=stan")
      else startRefresh(() => router.refresh())
    } catch {
      setError("That message didn't send. Please try again.")
    } finally {
      setPending(false)
    }
  }

  function send(event: FormEvent) {
    event.preventDefault()
    // Typed text edits a draft under review; before that it is a request of its own, not an answer to this intro.
    void sendText(draft.trim(), Boolean(intro?.reviewing))
  }

  const title = view === "asks" ? "Needs you" : "Intros"
  function useSuggestion(text: string) {
    setDraft(text)
    composerRef.current?.focus()
  }

  const composer = <Composer inputRef={composerRef} draft={draft} pending={pending} error={error} onDraft={setDraft} onSubmit={send} placeholder={intro?.personId ? "Message StanOS…" : "Ask StanOS for an introduction…"} />
  const backToList = view !== "stan" ? <button type="button" className="icon-btn -ml-1 md:hidden" aria-label="Back to intros" onClick={() => backToListNow(intro?.id)}><ChevronLeft /></button> : null

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      {view !== "stan" ? <section className={`${showList ? "flex" : "hidden"} list-pane md:flex`} aria-label={title}>
        <header className="pane-header">
          <h1>{title}</h1>
          {shown.length ? <span className="count">{shown.length}</span> : null}
        </header>
        {shown.length || query ? <div className="px-3 pb-2">
          <SearchField inputRef={searchRef} value={query} onChange={setQuery} label="Search intros" placeholder="Search intros" />
        </div> : null}
        <div className="list-scroll">
          {shown.length === 0 ? (
            query
              ? <EmptyState icon={Inbox} title="No matches">Try a name, a handle, or something from the conversation.</EmptyState>
              : <div className="md:hidden">{view === "asks"
                ? <EmptyState icon={Check} title="You're all caught up">Introductions that need your yes will show up here.</EmptyState>
                : <EmptyState icon={Handshake} title="No intros yet">Your next introduction starts with a conversation.</EmptyState>}</div>
          ) : <ul className="flex flex-col gap-px">
            {shown.map((item) => {
              const tone = toneOf(item)
              return <li key={item.id}>
                <button type="button" data-row-id={item.id} className="list-row" data-selected={item.id === intro?.id} data-unread={item.needsYes} aria-current={item.id === intro?.id ? "true" : undefined} onClick={() => pick(item.id)}>
                  <Avatar name={item.name} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="list-row-title">
                      <span className="list-row-name">{item.name}</span>
                      <span className="list-row-time">{item.time}</span>
                    </span>
                    <span className="status-line" data-tone={tone}><span className="status-dot" /><span>{statusLabel(item)}</span></span>
                    {item.preview ? <span className="list-row-line">{item.preview}</span> : null}
                  </span>
                </button>
              </li>
            })}
          </ul>}
        </div>
      </section> : null}

      <section className={`${showList && view !== "stan" ? "hidden" : "flex"} detail-pane min-h-0 min-w-0 flex-1 flex-col bg-white md:flex`}>
        {intro ? <>
          <header className="detail-header">
            {backToList}
            {intro.personId ? <Avatar name={intro.name} size={26} /> : <span className="agent-mark"><Mark size={15} /></span>}
            <div className="flex min-w-0 flex-1 items-baseline gap-2">
              <h2 className="detail-title" tabIndex={-1}>{intro.personId ? intro.name : "StanOS"}</h2>
              <span className="detail-meta max-lg:hidden">{intro.personId ? metaLine(intro) : "Your connection concierge"}</span>
            </div>
            {intro.personId ? <div className="flex items-center gap-1">
              <span className="max-sm:hidden"><StatusBadge tone={toneOf(intro)}>{statusLabel(intro)}</StatusBadge></span>
              <Link href={`/graph?person=${encodeURIComponent(intro.personId)}`} className="icon-btn" aria-label="View connection map" title="View connection map"><MapIcon /></Link>
              <button type="button" className="icon-btn xl:hidden" aria-pressed={sheet} aria-label="Details" title={sheet ? "Hide details" : "Show details"} onClick={() => setSheet((open) => !open)}><PanelRight /></button>
              <button type="button" className="icon-btn max-xl:hidden" aria-pressed={details} aria-label="Details" title={details ? "Hide details" : "Show details"} onClick={toggleDetails}><PanelRight /></button>
            </div> : null}
          </header>
          <div className="relative flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              <div ref={scroller} className="thread-scroll">
                <div key={intro.id} className="thread">
                  {intro.path ? <div className={`route-inline ${hasRail && details ? "xl:hidden" : ""}`}><Waypoints aria-hidden /><p className="min-w-0 flex-1">{intro.path}</p></div> : null}
                  {intro.messages[0] ? <p className="thread-date">{dayLabel(intro.messages[0].time)}</p> : <p className="py-4 text-center text-[12px] text-faint">Ask StanOS about this introduction.</p>}
                  <Thread messages={intro.messages} outgoing={(pending || refreshing) && outgoingFor === intro.id ? outgoing : ""} typing={pending && outgoingFor === intro.id} />
                  {intro.needsYes
                    ? <DecisionCard intro={intro} sendYourself={sendYourself} pending={pending} copied={copiedId === intro.id} onCopy={() => void copyMessage()} onSend={(text) => void sendText(text)} />
                    : intro.ask ? <SentMessage intro={intro} sendYourself={sendYourself} copied={copiedId === intro.id} onCopy={() => void copyMessage()} /> : null}
                </div>
              </div>
              {intro.personId && !intro.needsYes
                ? <p className="composer-note">Replies from {intro.name.split(/\s+/)[0]} show up here. To start something new, <Link href="/inbox?view=stan">ask StanOS</Link>.</p>
                : composer}
            </div>
            {hasRail ? <div className="rail-slot" data-open={details} data-sheet={sheet} data-motion={motion}><DetailsRail intro={intro} open={wide ? details : sheet} /></div> : null}
          </div>
        </> : <>
          {view !== "stan" ? <header className="detail-header md:hidden">{backToList}<h2 className="detail-title">{title}</h2></header> : null}
          <div className="welcome">
            {view === "asks" ? <div className="welcome-inner text-center">
              <span className="welcome-mark"><Check className="size-[18px] text-brand" strokeWidth={2} /></span>
              <h2>You&apos;re all caught up</h2>
              <p className="welcome-lede">Nothing needs a decision right now. When an introduction is ready for your yes, it lands here.</p>
              <Link href="/inbox?view=stan" className="btn btn-secondary mt-6">Ask StanOS for an intro</Link>
            </div> : <div className="welcome-inner">
              <span className="welcome-mark"><Mark size={22} /></span>
              <h2>Who would you like to meet?</h2>
              <p className="welcome-lede">Tell StanOS what you&apos;re working toward. It finds the right person, through someone you already know.</p>
              {composer}
              <div className="suggestions">
                <button type="button" onClick={() => useSuggestion("I'd like to collaborate with ")} className="suggestion"><Handshake /><span><strong>Find a collaborator</strong><span>Someone to build or create with</span></span></button>
                <button type="button" onClick={() => useSuggestion("Introduce me to someone at ")} className="suggestion"><BriefcaseBusiness /><span><strong>Meet someone at a company</strong><span>A warm path into a team</span></span></button>
                <button type="button" onClick={() => useSuggestion("Who should I meet at this event? ")} className="suggestion"><CalendarDays /><span><strong>Find people at an event</strong><span>Who&apos;s worth meeting there</span></span></button>
              </div>
            </div>}
          </div>
        </>}
      </section>
    </div>
  )
}

function DecisionCard({ intro, sendYourself, pending, copied, onCopy, onSend }: {
  intro: AccountThread
  sendYourself: boolean
  pending: boolean
  copied: boolean
  onCopy: () => void
  onSend: (text: string) => void
}) {
  const first = intro.recipient.split(/\s+/)[0]
  return (
    <section className="card msg md:ml-9" aria-label={intro.reviewing ? `Message to ${intro.recipient}` : "Choose this introduction"}>
      <div className="card-head">
        <h3 className="card-title">{intro.reviewing ? `Message to ${intro.recipient}` : "Choose this introduction"}</h3>
        {intro.channel ? <span className="card-meta">{intro.channel}</span> : null}
      </div>
      {intro.reviewing ? <>
        <p className="card-body">{intro.ask}</p>
        <p className="card-note">{sendYourself ? "Use this message to send yourself, or tell StanOS what to change below." : "Send it as is, or tell StanOS what to change below."}</p>
      </> : intro.path ? <p className="card-body flex gap-2.5 text-ink-soft"><Waypoints className="mt-1 size-3.5 shrink-0 text-brand" aria-hidden /><span>{intro.path}</span></p> : null}
      <div className="card-actions">
        <button type="button" disabled={pending || (intro.reviewing && !intro.ask)} onClick={() => onSend(intro.reviewing ? "SEND" : "YES")} className="btn btn-primary">
          {pending ? <span className="spinner" aria-hidden /> : <Check strokeWidth={2.25} />}
          {intro.reviewing ? sendYourself ? "Use this message" : `Send to ${intro.recipient}` : sendYourself ? "Get message to send" : `Ask ${first}`}
        </button>
        <button type="button" disabled={pending} onClick={() => onSend(intro.reviewing ? "CANCEL" : "NO")} className="btn btn-secondary">{intro.reviewing ? "Cancel" : "Skip"}</button>
        {!intro.reviewing ? <button type="button" disabled={pending} onClick={() => onSend("PREVIEW")} className="btn btn-ghost">Preview or edit message</button> : null}
        {intro.reviewing && sendYourself ? <button type="button" onClick={onCopy} className="btn btn-ghost ml-auto">{copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy"}</button> : null}
      </div>
    </section>
  )
}

function SentMessage({ intro, sendYourself, copied, onCopy }: { intro: AccountThread; sendYourself: boolean; copied: boolean; onCopy: () => void }) {
  const card = <section className="card">
    <div className="card-head">
      <h3 className="card-title">Message to {intro.recipient}</h3>
      {intro.channel ? <span className="card-meta">{intro.channel}</span> : null}
    </div>
    <p className="card-body">{intro.ask}</p>
    {sendYourself ? <div className="card-actions"><button type="button" onClick={onCopy} className="btn btn-secondary btn-sm">{copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy message"}</button></div> : null}
  </section>
  if (intro.messageSent) return <details className="msg md:ml-9"><summary className="sent-toggle"><ChevronRight aria-hidden />View sent message</summary><div className="mt-3">{card}</div></details>
  return <div className="msg md:ml-9">{card}</div>
}

function DetailsRail({ intro, open }: { intro: AccountThread; open: boolean }) {
  const direct = !intro.friendId || intro.recipient === intro.name
  return (
    <aside className="rail" aria-label="Introduction details" inert={!open}>
      <div className="flex flex-col items-center px-5 pt-7 pb-5 text-center">
        <Avatar name={intro.name} size={48} />
        <p className="mt-3 text-[15px] font-semibold tracking-[-0.012em] text-ink">{intro.name}</p>
        {intro.handle ? <p className="mt-0.5 text-[12px] text-mute">{intro.handle}</p> : null}
      </div>
      <section className="rail-section">
        <h3 className="rail-title">Route</h3>
        <ol className="route">
          <li><span className="route-node" /><span className="min-w-0"><span className="route-name">You</span><span className="route-role">Asking</span></span></li>
          {!direct ? <li><span className="route-node" /><span className="min-w-0"><span className="route-name">{intro.recipient}</span><span className="route-role">Knows you both</span></span></li> : null}
          <li><span className="route-node" /><span className="min-w-0"><span className="route-name">{intro.name}</span><span className="route-role">{direct ? "Direct ask" : "Introduction"}</span></span></li>
        </ol>
        {intro.path ? <p className="mt-4 text-[12px] leading-[1.55] text-ink-soft">{intro.path}</p> : null}
      </section>
      <section className="rail-section">
        <h3 className="rail-title">Details</h3>
        <dl className="props">
          <dt>Status</dt><dd><StatusBadge tone={toneOf(intro)}>{statusLabel(intro)}</StatusBadge></dd>
          {intro.city ? <><dt>Location</dt><dd>{intro.city}</dd></> : null}
          {intro.audience ? <><dt>Audience</dt><dd>{intro.audience}</dd></> : null}
          {intro.channel ? <><dt>Channel</dt><dd>{intro.channel}</dd></> : null}
          {intro.time ? <><dt>Updated</dt><dd className="tnum">{intro.time}</dd></> : null}
        </dl>
      </section>
      {intro.personId ? <section className="rail-section">
        <Link href={`/people?person=${encodeURIComponent(intro.personId)}`} className="rail-link"><UserRound />Open profile</Link>
        <Link href={`/graph?person=${encodeURIComponent(intro.personId)}`} className="rail-link"><MapIcon />View on map</Link>
      </section> : null}
    </aside>
  )
}

function Thread({ messages, outgoing, typing }: { messages: AccountMessage[]; outgoing: string; typing: boolean }) {
  const groups = useMemo(() => {
    const next: { from: AccountMessage["from"]; items: AccountMessage[] }[] = []
    const shown = outgoing ? [...messages, { id: "outgoing", from: "you" as const, text: outgoing, time: "" }] : messages
    for (const message of shown) {
      const last = next[next.length - 1]
      if (last && last.from === message.from) last.items.push(message)
      else next.push({ from: message.from, items: [message] })
    }
    return next
  }, [messages, outgoing])
  return <>{groups.map((group, index) => group.from === "you"
    ? <div key={`${index}-you`} className="user-msg msg">{group.items.map((message) => <p key={message.id} className="user-bubble">{message.text}</p>)}</div>
    : <div key={`${index}-${group.from}`} className="agent-msg msg">
      <span aria-hidden className="agent-mark"><Mark size={15} /></span>
      <div className="min-w-0 flex-1">
        <p className="agent-name">StanOS<time>{group.items[0].time}</time></p>
        {group.items.map((message) => <p key={message.id} className="agent-text">{message.text}</p>)}
      </div>
    </div>)}
    <span role="status" className="sr-only">{typing ? "StanOS is replying" : ""}</span>
    {typing ? <div className="agent-msg msg" aria-hidden>
      <span className="agent-mark"><Mark size={15} /></span>
      <div className="typing"><span /><span /><span /></div>
    </div> : null}</>
}

function Composer({ inputRef, draft, pending, error, onDraft, onSubmit, placeholder = "Message StanOS" }: {
  inputRef: RefObject<HTMLTextAreaElement | null>; draft: string; pending: boolean; error: string; onDraft: (value: string) => void; onSubmit: (event: FormEvent) => void; placeholder?: string
}) {
  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.style.height = "auto"
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`
  }, [draft, inputRef])

  return <form className="composer" onSubmit={onSubmit}>
    <div className="composer-box">
      <textarea ref={inputRef} rows={1} aria-label="Message StanOS" enterKeyHint="send" value={draft} placeholder={placeholder} onChange={(event) => onDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (draft.trim() && !pending) event.currentTarget.form?.requestSubmit() } }} />
      <div className="composer-bar">
        <span className="composer-hint">Enter to send · Shift + Enter for a new line</span>
        <button type="submit" disabled={pending || !draft.trim()} aria-label={pending ? "Sending" : "Send"} className="composer-send ml-auto">{pending ? <span className="spinner" aria-hidden /> : <ArrowUp className="size-4" strokeWidth={2.25} />}</button>
      </div>
    </div>
    {error ? <p role="alert" className="composer-error">{error}</p> : null}
  </form>
}

const toneOf = threadTone
const statusLabel = threadStatusLabel

function dayLabel(time: string) {
  return /\d:\d\d/.test(time) ? "Today" : time
}

function metaLine(thread: AccountThread) {
  return [...new Set([thread.handle, thread.city].filter(Boolean))].join(" · ")
}

function useWideScreen() {
  const [wide, setWide] = useState(true)
  useLayoutEffect(() => {
    const query = window.matchMedia("(min-width: 1280px)")
    const apply = () => setWide(query.matches)
    apply()
    query.addEventListener("change", apply)
    return () => query.removeEventListener("change", apply)
  }, [])
  return wide
}
