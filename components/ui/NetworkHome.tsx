"use client"

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { ArrowUp, RotateCcw, X } from "lucide-react"
import { Mark } from "@/components/brand/Mark"
import { LivingNetwork, livingSeatIds } from "@/components/ui/LivingNetwork"
import type { GraphModel, GraphNode } from "@/components/ui/graph-data"
import type { LivingModel } from "@/components/ui/living-graph-data"
import { matchNetworkAsk, type AskPerson } from "@/lib/network/ask-graph"
import { Avatar } from "@/components/ui/workspace"

import type { XNetworkStatus } from "@/lib/sync/x-network"

type Note = { id: string; from: "you" | "stan"; text: string; followId?: string }

const HELLO: Note = {
  id: "hello",
  from: "stan",
  text: "Ask for someone by name, or describe who you need. I'll find them on your graph.",
}

const IDEAS = [
  "I need someone to host an event with",
  "Follow someone I might already know",
  "Who can introduce me to an investor?",
]

export function NetworkHome({
  connected,
  sync,
  model,
  nodes,
  counts,
}: {
  connected: boolean
  sync?: XNetworkStatus
  model: LivingModel
  nodes: GraphNode[]
  counts: GraphModel["counts"]
}) {
  const router = useRouter()
  useEffect(() => {
    if (!sync || (sync.state === "complete" || sync.state === "partial")) return
    const timer = setInterval(() => router.refresh(), 10_000)
    return () => clearInterval(timer)
  }, [router, sync])
  const [chatOpen, setChatOpen] = useState(false)
  const [focus, setFocus] = useState<{ id: string; token: number } | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [following, setFollowing] = useState<string[]>([])
  const [notes, setNotes] = useState<Note[]>([HELLO])
  const scroller = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const chatOpenRef = useRef(false)
  const request = useRef(0)
  const token = useRef(0)
  const openedFromLink = useRef(false)
  chatOpenRef.current = chatOpen
  const onGraph = useMemo(() => {
    const seats = new Set(livingSeatIds(model))
    return nodes.filter((node) => !node.self && node.id !== "you" && seats.has(node.id))
  }, [model, nodes])
  const selected = onGraph.find((node) => node.id === selectedId) ?? null
  const via = selected?.route.find((step) => step.id !== "you" && step.id !== selected.id)

  function scrollThread() {
    requestAnimationFrame(() => {
      const node = scroller.current
      if (node) node.scrollTop = node.scrollHeight
    })
  }

  function reveal(id: string) {
    if (!onGraph.some((node) => node.id === id)) return
    token.current += 1
    setSelectedId(id)
    setFocus({ id, token: token.current })
    scrollThread()
  }

  function personNamed(text: string) {
    const lower = text.toLowerCase()
    return [...onGraph].sort((a, b) => b.name.length - a.name.length).find((node) => lower.includes(node.name.toLowerCase())) ?? null
  }

  function closeChat() {
    chatOpenRef.current = false
    setChatOpen(false)
    setFocus(null)
    setSelectedId(null)
  }

  function restart() {
    request.current += 1
    token.current += 1
    setPending(false)
    setNotes([HELLO])
    setDraft("")
    setError("")
    setFollowing([])
    setSelectedId(null)
    setFocus(null)
    composerRef.current?.focus()
    void fetch("/api/account/reset-chat", { method: "POST" }).then(() => router.refresh())
  }

  async function ask(text: string) {
    const trimmed = text.trim()
    if (!trimmed || pending) return false
    const id = token.current + 1
    token.current = id
    const mine = request.current + 1
    request.current = mine
    const local = matchNetworkAsk(trimmed, onGraph as AskPerson[])
    setNotes((current) => [...current, { id: `you-${id}`, from: "you", text: trimmed }])
    setDraft("")
    setError("")
    setPending(true)
    if (local && chatOpenRef.current) reveal(local.id)
    else scrollThread()
    try {
      const response = await fetch("/api/account/message", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: trimmed }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string; reply?: string }
      if (request.current !== mine) return false
      if (!response.ok) {
        const message = data.error || "That message didn't send."
        setError(message)
        setNotes((current) => [...current, { id: `stan-${id}`, from: "stan", text: message }])
        return false
      }
      const reply = data.reply?.trim() || "Sent. I'll keep going in this thread."
      const named = personNamed(reply)
      const hit = named ? matchNetworkAsk(named.name, onGraph as AskPerson[]) : local
      setNotes((current) => [...current, {
        id: `stan-${id}`,
        from: "stan",
        text: reply,
        followId: hit?.follow ? hit.id : undefined,
      }])
      if (chatOpenRef.current && hit) reveal(hit.id)
      else scrollThread()
      router.refresh()
      return true
    } catch {
      setError("That message didn't send. Please try again.")
      setNotes((current) => [...current, { id: `stan-${id}`, from: "stan", text: "That message didn't send. Please try again." }])
      return false
    } finally {
      if (request.current === mine) setPending(false)
      scrollThread()
    }
  }

  function follow(id: string, name: string) {
    if (following.includes(id) || pending) return
    reveal(id)
    void ask(`Follow ${name}`).then((ok) => {
      if (ok) setFollowing((current) => current.includes(id) ? current : [...current, id])
    })
  }

  useEffect(() => {
    if (openedFromLink.current) return
    const person = new URLSearchParams(window.location.search).get("person")
    if (!person || !onGraph.some((node) => node.id === person)) return
    openedFromLink.current = true
    token.current += 1
    setSelectedId(person)
    setFocus({ id: person, token: token.current })
  }, [onGraph])

  useEffect(() => {
    if (!chatOpen) return
    composerRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      const target = event.target
      if (target instanceof HTMLElement && target.closest(".graph-search")) return
      closeChat()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [chatOpen])

  function pick(id: string, mode: "select" | "toggle" = "select") {
    if (!id || id === "you" || (mode === "toggle" && focus?.id === id)) {
      setFocus(null)
      setSelectedId(null)
      return
    }
    token.current += 1
    setSelectedId(id)
    setFocus({ id, token: token.current })
  }

  return (
    <div className="network-home" data-foot={connected ? undefined : "true"}>
      {sync && sync.state !== "complete" ? <p role="status" className="absolute bottom-6 left-24 z-20 max-w-md rounded-xl border bg-white px-4 py-3 text-sm">{sync.message} {sync.state === "error" ? <a href="/connect" className="underline">Connections</a> : null}</p> : null}
      <LivingNetwork
        model={model}
        profiles={nodes}
        counts={counts}
        href={connected ? undefined : "/connect"}
        label={connected ? "" : "Unravel your own network graph"}
        toolbar
        focusId={focus?.id ?? null}
        focusToken={focus?.token ?? 0}
        onSelect={pick}
      />
      {chatOpen ? (
      <aside className="network-stan network-ask-panel" aria-label="Ask StanOS">
        <header className="network-stan-head">
          <span className="agent-mark"><Mark size={15} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="detail-title">StanOS</h2>
            <p className="detail-meta">On your graph</p>
          </div>
          <div className="network-stan-tools">
            <button type="button" className="icon-btn" aria-label="Reset chat" title="Reset chat" onClick={restart}><RotateCcw /></button>
            <button type="button" className="icon-btn" aria-label="Close StanOS" onClick={closeChat}><X /></button>
          </div>
        </header>
        <div ref={scroller} className="thread-scroll">
          <div className="thread">
            {notes.map((note) => note.from === "you" ? (
              <div key={note.id} className="user-msg msg"><p className="user-bubble">{note.text}</p></div>
            ) : (
              <div key={note.id} className="agent-msg msg">
                <span aria-hidden className="agent-mark"><Mark size={15} /></span>
                <div className="min-w-0 flex-1">
                  <p className="agent-name">StanOS</p>
                  <p className="agent-text">{note.text}</p>
                  {note.followId ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm mt-2"
                      disabled={pending || following.includes(note.followId)}
                      onClick={() => follow(note.followId as string, nodes.find((node) => node.id === note.followId)?.name ?? "them")}
                    >
                      {following.includes(note.followId) ? "Following" : "Follow"}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
            {pending ? (
              <div className="agent-msg msg" aria-hidden>
                <span className="agent-mark"><Mark size={15} /></span>
                <div className="typing"><span /><span /><span /></div>
              </div>
            ) : null}
            <span role="status" className="sr-only">{pending ? "StanOS is replying" : ""}</span>
            {!pending && notes.length === 1 ? (
              <div className="network-stan-ideas">
                {IDEAS.map((idea) => <button key={idea} type="button" onClick={() => void ask(idea)}>{idea}</button>)}
              </div>
            ) : null}
          </div>
        </div>
        {selected ? (
          <div className="network-stan-focus">
            <Avatar name={selected.name} size={28} />
            <div className="min-w-0 flex-1">
              <p className="network-stan-focus-name">{selected.name}</p>
              <p className="network-stan-focus-line">{via ? `Through ${via.name}` : selected.tone === "attention" ? "Needs you" : selected.line || "On your graph"}</p>
            </div>
            {selected.tone === "attention" ? <span className="network-stan-ping" title="Needs you">Needs you</span> : null}
            {!via ? (
              <button type="button" className="btn btn-secondary btn-sm" disabled={pending || following.includes(selected.id)} onClick={() => follow(selected.id, selected.name)}>
                {following.includes(selected.id) ? "Following" : "Follow"}
              </button>
            ) : null}
          </div>
        ) : null}
        {error ? <p className="network-stan-error">{error}</p> : null}
        <form className="composer" onSubmit={(event: FormEvent) => { event.preventDefault(); void ask(draft) }}>
          <div className="composer-box">
            <textarea
              ref={composerRef}
              rows={1}
              aria-label="Ask StanOS"
              placeholder="Ask StanOS…"
              value={draft}
              disabled={pending}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void ask(draft)
                }
              }}
            />
            <div className="composer-bar">
              <span className="composer-hint">Enter to send</span>
              <button type="submit" disabled={pending || !draft.trim()} aria-label="Send" className="composer-send ml-auto"><ArrowUp className="size-4" strokeWidth={2.25} /></button>
            </div>
          </div>
        </form>
      </aside>
      ) : (
        <div className="network-ask">
          <button type="button" className="network-ask-launch" aria-label="Ask StanOS" onClick={() => setChatOpen(true)}>
            <Mark size={30} />
          </button>
        </div>
      )}
    </div>
  )
}
