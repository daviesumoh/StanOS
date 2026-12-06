import { ContactRound, MessageCircle, ShoppingBag, Mail, CalendarDays } from "lucide-react"

/** A small connection motif, built from the same shapes as the product. */
export function ConnectionArtwork({ compact = false }: { compact?: boolean }) {
  return (
    <svg viewBox="0 0 320 180" fill="none" aria-hidden className={compact ? "connection-artwork compact" : "connection-artwork"}>
      <ellipse cx="160" cy="100" rx="112" ry="66" fill="#F0EDE6" />
      <path d="M67 103C90 103 103 59 157 62C209 65 214 118 261 111" stroke="#B4A7EA" strokeWidth="1.5" strokeDasharray="4 5" />
      <g transform="translate(36 68) rotate(-9 41 38)">
        <rect width="83" height="77" rx="17" fill="white" stroke="#E8E4DD" />
        <circle cx="41.5" cy="29" r="15" fill="#EEE8D9" />
        <path d="M36 29a5.5 5.5 0 1 1 11 0M31 40c2-9 19-9 21 0" stroke="#A49576" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M26 57h31M32 63h19" stroke="#D7D1C6" strokeWidth="3" strokeLinecap="round" />
      </g>
      <g transform="translate(204 49) rotate(9 41 38)">
        <rect width="83" height="77" rx="17" fill="white" stroke="#E8E4DD" />
        <circle cx="41.5" cy="29" r="15" fill="#E4EDE7" />
        <path d="M36 29a5.5 5.5 0 1 1 11 0M31 40c2-9 19-9 21 0" stroke="#749280" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M26 57h31M32 63h19" stroke="#D7D1C6" strokeWidth="3" strokeLinecap="round" />
      </g>
      <rect x="128" y="40" width="66" height="66" rx="22" fill="#E6DFFC" stroke="white" strokeWidth="5" />
      <path d="M156 60h-5a9 9 0 0 0 0 18h6m9-18h5a9 9 0 0 1 0 18h-6m-11-9h14" stroke="#6E55C7" strokeWidth="4" strokeLinecap="round" />
      <circle cx="249" cy="124" r="12" fill="#DDEBE1" stroke="white" strokeWidth="3" />
      <path d="m245 124 3 3 5-6" stroke="#517B60" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m111 34 2-6 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="#C8B8EE" />
      <circle cx="191" cy="142" r="3" fill="#D6C4A7" />
    </svg>
  )
}

export function ProviderIcon({ name }: { name: string }) {
  if (name === "X") return <span className="provider-icon provider-x"><svg viewBox="0 0 24 24" aria-hidden><path fill="currentColor" d="M18.9 2H22l-6.8 7.8L23.2 22h-6.3L12 14.6 5.5 22H2.3l7.9-9L1 2h6.5l4.4 6.6L18.9 2Zm-1.1 18h1.7L6.5 3.9H4.7L17.8 20Z" /></svg></span>
  if (name === "LinkedIn") return <span className="provider-icon provider-linkedin"><svg viewBox="0 0 24 24" aria-hidden><path fill="currentColor" d="M4.7 3.3A2.2 2.2 0 1 0 4.7 7.7 2.2 2.2 0 0 0 4.7 3.3ZM3 9h3.4v12H3V9Zm5.6 0H12v1.6h.1c.5-.9 1.6-1.8 3.4-1.8 3.6 0 4.3 2.4 4.3 5.5V21H16.4v-5.3c0-1.3 0-2.9-1.8-2.9s-2 1.4-2 2.8V21H8.6V9Z" /></svg></span>
  if (name === "Instagram") return <span className="provider-icon provider-instagram"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r=".75" fill="currentColor" stroke="none" /></svg></span>
  if (name === "iMessage") return <span className="provider-icon provider-message"><MessageCircle aria-hidden className="fill-current" /></span>
  if (name === "Contacts") return <span className="provider-icon provider-contacts"><ContactRound aria-hidden /></span>
  if (name === "Gmail" || name === "Outlook") return <span className="provider-icon provider-contacts"><Mail aria-hidden /></span>
  if (/Calendar/.test(name)) return <span className="provider-icon provider-contacts"><CalendarDays aria-hidden /></span>
  return <span className="provider-icon provider-store"><ShoppingBag aria-hidden /></span>
}
