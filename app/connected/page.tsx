// Where Composio sends people after they sign in (Gmail, Calendar, Eventbrite): a Moot page
// that says what happens next and takes them back to the chat, instead of Composio's.
import { stanosNumber } from "@/lib/cards/cards"
import { paidIngestOn } from "@/lib/paid"

export const dynamic = "force-dynamic"

const APPS: Record<string, { name: string; next: string }> = {
  gmail: { name: "Gmail", next: "I'm reading who you email (names and dates only, never what you wrote)." },
  googlecalendar: { name: "Google Calendar", next: "I'm reading who you meet and your upcoming events." },
  eventbrite: { name: "Eventbrite", next: "I'm checking your upcoming tickets." },
  twitter: { name: "X", next: "I'm reading who you follow." },
}

export default async function Connected({ searchParams }: { searchParams: Promise<{ app?: string; status?: string }> }) {
  const { app, status } = await searchParams
  const a = APPS[app ?? ""] ?? { name: "your account", next: "I'm syncing it now." }
  const failed = status && !/^(success|ok|active)$/i.test(status)
  const back = `sms:${stanosNumber()}`
  return (
    <main style={wrap}>
      <div style={box}>
        <div style={logo} aria-hidden>S</div>
        <p style={eyebrow}>Moot</p>
        <h1 style={h1}>{failed ? "That didn't connect" : `${a.name} is connected`}</h1>
        <p style={muted}>{failed ? (paidIngestOn() ? "No worries. Head back to the chat and text \"connect google\" to try again." : "Connecting accounts is turned off now that the hackathon's over.") : `${a.next} I'll text you as soon as it's done.`}</p>
        <a href={back} style={button}>Back to iMessage</a>
        <p style={fine}>Text &quot;what do you know about me&quot; anytime to see or remove what&apos;s connected.</p>
      </div>
    </main>
  )
}

const wrap = { minHeight: "100dvh", display: "grid", placeItems: "center", background: "#f4f4f5", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", padding: "max(24px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom))" } as const
const box = { background: "#fff", borderRadius: 20, padding: "32px 20px", maxWidth: 360, width: "100%", textAlign: "center", boxShadow: "0 1px 3px rgba(0,0,0,.08), 0 8px 24px rgba(0,0,0,.06)" } as const
const logo = { width: 48, height: 48, margin: "0 auto 12px", borderRadius: 12, background: "#5b4bff", color: "#fff", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 22 } as const
const eyebrow = { margin: 0, fontSize: 12, letterSpacing: ".08em", textTransform: "uppercase", color: "#71717a" } as const
const h1 = { margin: "6px 0 4px", fontSize: 24, fontWeight: 650, color: "#111" } as const
const muted = { margin: "8px 0", fontSize: 15, lineHeight: 1.45, color: "#52525b" } as const
const fine = { margin: "16px 0 0", fontSize: 13, lineHeight: 1.4, color: "#a1a1aa" } as const
const button = { display: "block", marginTop: 16, padding: "14px 0", borderRadius: 12, background: "#0a84ff", color: "#fff", fontSize: 17, fontWeight: 600, textDecoration: "none" } as const
