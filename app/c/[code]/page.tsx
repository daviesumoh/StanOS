// A StanOS card: the owner's name, a QR code that opens iMessage to StanOS with the card's
// text typed in, and the same as a button for whoever opens the link on their phone.
import QRCode from "qrcode"
import { cardOwner, findCard, joinUrl, smsLink } from "@/lib/cards/cards"
import { appleWalletOn, googleWalletOn } from "@/lib/cards/wallet"

export const dynamic = "force-dynamic"

export default async function CardPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const card = findCard(code)
  const owner = card ? cardOwner(card) : null
  if (!card || !owner) {
    return <main style={wrap}><div style={box}><h1 style={h1}>This card isn't active</h1><p style={muted}>Ask whoever shared it for a fresh one.</p></div></main>
  }
  const link = smsLink(card)
  const svg = (await QRCode.toString(joinUrl(card), { type: "svg", margin: 1, width: 260, color: { dark: "#111111", light: "#ffffff" } })).replace('width="260"', 'width="100%"').replace('height="260"', 'height="auto"')
  const firstName = (owner.name ?? "A friend").split(/\s+/)[0]
  return (
    <main style={wrap}>
      <div style={box}>
        <p style={eyebrow}>StanOS card</p>
        <h1 style={h1}>{owner.name ?? "A friend"}</h1>
        {owner.bio ? <p style={muted}>{owner.bio}</p> : null}
        <div style={qr} dangerouslySetInnerHTML={{ __html: svg }} />
        <p style={muted}>Scan with your camera. {card.introTo ? `${firstName} wants to introduce you to someone.` : `It'll set up a chat with ${firstName}.`}</p>
        <a href={joinUrl(card)} style={button}>Open</a>
        <a href={link} style={{ ...button, background: "#e4e4e7", color: "#111" }}>Or text StanOS</a>
        {appleWalletOn() ? <a href={`/c/${card.code}/apple`} style={wallet}>Add to Apple Wallet</a> : null}
        {googleWalletOn() ? <a href={`/c/${card.code}/google`} style={wallet}>Save to Google Wallet</a> : null}
        <p style={tiny}>Card {card.code}</p>
      </div>
    </main>
  )
}

const wrap = { minHeight: "100dvh", display: "grid", placeItems: "center", background: "#f4f4f5", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", padding: "max(24px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom))" } as const
const box = { background: "#fff", borderRadius: 20, padding: "28px 20px", maxWidth: 360, width: "100%", textAlign: "center", boxShadow: "0 1px 3px rgba(0,0,0,.08), 0 8px 24px rgba(0,0,0,.06)" } as const
const eyebrow = { margin: 0, fontSize: 12, letterSpacing: ".08em", textTransform: "uppercase", color: "#71717a" } as const
const h1 = { margin: "6px 0 4px", fontSize: 26, fontWeight: 650, color: "#111" } as const
const muted = { margin: "8px 0", fontSize: 15, lineHeight: 1.4, color: "#52525b" } as const
const qr = { margin: "20px auto 12px", width: "100%", maxWidth: 260 } as const
const button = { display: "block", marginTop: 16, padding: "14px 0", borderRadius: 12, background: "#0a84ff", color: "#fff", fontSize: 17, fontWeight: 600, textDecoration: "none" } as const
const wallet = { display: "block", marginTop: 10, padding: "12px 0", borderRadius: 12, background: "#111", color: "#fff", fontSize: 15, fontWeight: 600, textDecoration: "none" } as const
const tiny = { margin: "14px 0 0", fontSize: 12, color: "#a1a1aa" } as const
