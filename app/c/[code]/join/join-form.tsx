"use client"

import { useEffect, useState } from "react"

type View = { name: string | null; offer: string; answered: "yes" | "no" | null; status: "asking" | "connected" | "closed" | null; contact: { name: string; phone: string } | null }

export function JoinForm({ code, ownerName, groupWith }: { code: string; ownerName: string | null; groupWith: string | null }) {
  const [group, setGroup] = useState<{ link: string | null; with: string } | null>(null)
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [token, setToken] = useState<string | null>(null)
  const [v, setV] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // While StanOS waits on the person being asked, check for their answer every few seconds.
  useEffect(() => {
    if (!token || v?.status !== "asking") return
    const t = setInterval(async () => {
      const r = await fetch(`/api/cards/session/${token}`)
      if (r.ok) setV(await r.json())
    }, 3000)
    return () => clearInterval(t)
  }, [token, v?.status])

  if (!ownerName) return <Shell><h1 style={h1}>This card isn't active</h1><p style={muted}>Ask whoever shared it for a fresh one.</p></Shell>

  async function join(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    const r = await fetch(`/api/cards/${code}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, phone }) })
    const j = await r.json()
    setBusy(false)
    if (!j.ok) return setError(j.error)
    setToken(j.token)
    if (j.group) setGroup(j.group)
    setV({ name, offer: j.offer, answered: j.group ? "yes" : null, status: null, contact: null })
  }

  async function answer(yes: boolean) {
    if (!token) return
    setBusy(true)
    const r = await fetch(`/api/cards/session/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ answer: yes ? "yes" : "no" }) })
    setBusy(false)
    if (r.ok) setV(await r.json())
  }

  if (!v) {
    return (
      <Shell>
        <p style={eyebrow}>StanOS</p>
        <h1 style={h1}>{groupWith ? `${ownerName} wants to put you in a chat with ${groupWith}` : `${ownerName} shared their card`}</h1>
        <p style={muted}>{groupWith ? "StanOS starts the group. No app, no LinkedIn." : "StanOS sets up the intro for you. No app, no LinkedIn."}</p>
        <form onSubmit={join} style={{ marginTop: 20, textAlign: "left" }}>
          <label style={label}>First name<input style={input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" required /></label>
          <label style={label}>Phone number <span style={{ color: "#a1a1aa" }}>(optional)</span><input style={input} value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" autoComplete="tel" placeholder="+1 416 555 0123" /></label>
          {error ? <p style={{ ...muted, color: "#dc2626" }}>{error}</p> : null}
          <button style={button} disabled={busy}>{busy ? "…" : "Continue"}</button>
        </form>
      </Shell>
    )
  }

  return (
    <Shell>
      <p style={eyebrow}>StanOS</p>
      <p style={bubble}>{v.offer}</p>
      {group?.link ? <a style={button} href={group.link}>Start the group chat</a> : null}
      {group && !group.link ? <p style={muted}>You're in! Watch for the group text.</p> : null}
      {v.answered === null ? (
        <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
          <button style={{ ...button, flex: 1 }} disabled={busy} onClick={() => answer(true)}>Yes</button>
          <button style={{ ...button, flex: 1, background: "#e4e4e7", color: "#111" }} disabled={busy} onClick={() => answer(false)}>No</button>
        </div>
      ) : null}
      {v.answered === "no" ? <p style={muted}>No problem. You're on StanOS now, so friends can intro you later.</p> : null}
      {v.status === "asking" ? <p style={bubble}>Asking now. This page updates when they answer.</p> : null}
      {v.status === "closed" ? <p style={bubble}>This one won't happen right now. You're on StanOS, so we'll find another way in.</p> : null}
      {v.status === "connected" && v.contact ? (
        <>
          <p style={bubble}>{v.contact.name} said yes! Here's their number. Say hi 👋</p>
          <a style={button} href={`sms:${v.contact.phone}`}>Text {v.contact.name}</a>
          <p style={tiny}>{v.contact.phone}</p>
        </>
      ) : null}
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main style={wrap}><div style={box}>{children}</div></main>
}

const wrap = { minHeight: "100dvh", display: "grid", placeItems: "center", background: "#f4f4f5", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", padding: "max(24px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom))" } as const
const box = { background: "#fff", borderRadius: 20, padding: "28px 24px", maxWidth: 380, width: "100%", textAlign: "center", boxShadow: "0 1px 3px rgba(0,0,0,.08), 0 8px 24px rgba(0,0,0,.06)" } as const
const eyebrow = { margin: 0, fontSize: 12, letterSpacing: ".08em", textTransform: "uppercase", color: "#71717a" } as const
const h1 = { margin: "6px 0 4px", fontSize: 24, fontWeight: 650, color: "#111" } as const
const muted = { margin: "8px 0", fontSize: 15, lineHeight: 1.4, color: "#52525b" } as const
const label = { display: "block", fontSize: 14, color: "#3f3f46", marginBottom: 12 } as const
const input = { display: "block", width: "100%", boxSizing: "border-box", marginTop: 6, padding: "12px 14px", fontSize: 17, borderRadius: 12, border: "1px solid #d4d4d8" } as const
const button = { display: "block", width: "100%", marginTop: 12, padding: "14px 0", borderRadius: 12, border: 0, background: "#0a84ff", color: "#fff", fontSize: 17, fontWeight: 600, textDecoration: "none", textAlign: "center" } as const
const bubble = { margin: "14px 0 0", padding: "12px 14px", borderRadius: 18, background: "#e9e9eb", color: "#111", fontSize: 16, lineHeight: 1.4, textAlign: "left" } as const
const tiny = { margin: "10px 0 0", fontSize: 13, color: "#71717a" } as const
