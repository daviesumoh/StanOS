"use client"

import { motionValue, useMotionValueEvent, type MotionValue } from "framer-motion"
import { useState, type ReactNode } from "react"

export function StatusBar({ dark = false }: { dark?: boolean }) {
  const tone = dark ? "text-white" : "text-ink"
  return (
    <div className={`relative z-40 flex h-[50px] items-center justify-between px-[26px] pt-[6px] text-[14px] font-semibold ${tone}`}>
      <span className="tabular-nums">9:41</span>
      <span className="flex items-center gap-[5px]">
        <svg width="17" height="11" viewBox="0 0 17 11" fill="currentColor" aria-hidden>
          <rect x="0" y="7" width="3" height="4" rx="0.8" />
          <rect x="4.5" y="5" width="3" height="6" rx="0.8" />
          <rect x="9" y="2.5" width="3" height="8.5" rx="0.8" />
          <rect x="13.5" y="0" width="3" height="11" rx="0.8" />
        </svg>
        <svg width="15" height="11" viewBox="0 0 15 11" fill="currentColor" aria-hidden>
          <path d="M7.5 2.3c2 0 3.8.8 5.2 2l1.1-1.1A9 9 0 0 0 7.5.7 9 9 0 0 0 1.2 3.2l1.1 1.1c1.4-1.2 3.2-2 5.2-2Zm0 3.2c1.1 0 2.1.4 2.9 1.1l1.1-1.1a5.8 5.8 0 0 0-8 0l1.1 1.1c.8-.7 1.8-1.1 2.9-1.1Zm0 3.2c-.3 0-.7.1-.9.3l.9 1.6.9-1.6a1.5 1.5 0 0 0-.9-.3Z" />
        </svg>
        <svg width="25" height="12" viewBox="0 0 25 12" fill="none" aria-hidden>
          <rect x="0.5" y="0.5" width="21" height="11" rx="3.2" stroke="currentColor" opacity="0.4" />
          <rect x="2" y="2" width="16" height="8" rx="2" fill="currentColor" />
          <path d="M23 4v4c.8-.3 1.3-1.1 1.3-2S23.8 4.3 23 4Z" fill="currentColor" opacity="0.4" />
        </svg>
      </span>
    </div>
  )
}

export function Avatar({ letter, tone, size = 36 }: { letter: string; tone: string; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-white"
      style={{ width: size, height: size, background: tone, fontSize: size * 0.4 }}
    >
      {letter}
    </span>
  )
}

export function ThreadHeader({ title, people }: { title: string; people: { letter: string; tone: string }[] }) {
  return (
    <div className="relative z-30 flex flex-col items-center border-b border-black/[0.06] bg-[#F7F7F8] pb-2">
      <svg className="absolute left-4 top-3 text-imessage" width="11" height="18" viewBox="0 0 11 18" fill="none" aria-hidden>
        <path d="M9.5 1.5 2 9l7.5 7.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="flex -space-x-2.5">
        {people.map((person) => (
          <Avatar key={person.letter} letter={person.letter} tone={person.tone} size={people.length > 1 ? 32 : 38} />
        ))}
      </div>
      <p className="mt-1 text-[11px] font-medium text-ink">{title}</p>
    </div>
  )
}

export function Bubble({ from, children, label }: { from: "you" | "them"; children: ReactNode; label?: string }) {
  if (from === "you") {
    return <p className="ml-auto w-fit max-w-[218px] rounded-[18px] rounded-br-[6px] bg-imessage px-3 py-[7px] text-[14px] leading-[19px] text-white">{children}</p>
  }
  return (
    <div className="max-w-[230px]">
      {label ? <p className="mb-0.5 pl-3 text-[10.5px] text-faint">{label}</p> : null}
      <div className="w-fit rounded-[18px] rounded-bl-[6px] bg-bubble px-3 py-[7px] text-[14px] leading-[19px] text-ink">{children}</div>
    </div>
  )
}

export function TypingBubble() {
  return (
    <div className="flex w-fit items-center gap-1 rounded-[18px] rounded-bl-[6px] bg-bubble px-3.5 py-3">
      <span className="dot h-[7px] w-[7px] rounded-full bg-[#8E8E93]" />
      <span className="dot h-[7px] w-[7px] rounded-full bg-[#8E8E93]" />
      <span className="dot h-[7px] w-[7px] rounded-full bg-[#8E8E93]" />
    </div>
  )
}

export function ComposeBar({ typed }: { typed?: MotionValue<string> }) {
  const [text, setText] = useState(typed?.get() ?? "")
  useMotionValueEvent(typed ?? DUMMY, "change", (value) => setText(value))
  const active = text.length > 0

  return (
    <div className="flex items-end gap-2 bg-white px-3 pb-2 pt-1.5">
      <span className="mb-[3px] flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full bg-[#EDEDEF] text-[#8E8E93]">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
          <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </span>
      <div className="flex min-h-[34px] flex-1 items-end rounded-[18px] border border-[#D9D9DD] py-[6px] pl-3 pr-[3px]">
        <p className="flex-1 pb-px text-[14px] leading-[19px]">
          {active ? (
            <>
              <span className="text-ink">{text}</span>
              {typed ? <span className="caret ml-px inline-block h-[17px] w-[2px] translate-y-[3px] bg-imessage" /> : null}
            </>
          ) : (
            <span className="text-[#B4B4B8]">iMessage</span>
          )}
        </p>
        <span className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full transition-[background-color,transform] duration-150 ease-out ${active ? "scale-100 bg-imessage" : "scale-90 bg-[#D1D1D6]"}`}>
          <svg width="12" height="14" viewBox="0 0 12 14" fill="none" aria-hidden>
            <path d="M6 12.5V2M1.5 6 6 1.5 10.5 6" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </div>
    </div>
  )
}

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]

export function Keyboard({ typed }: { typed?: MotionValue<string> }) {
  const [pressed, setPressed] = useState("")
  useMotionValueEvent(typed ?? DUMMY, "change", (value) => {
    const last = value.slice(-1).toLowerCase()
    setPressed(last === " " ? "space" : last)
  })

  return (
    <div className="h-[216px] bg-[#D2D4DA] px-[3px] pb-[26px] pt-[8px]">
      <div className="flex h-full flex-col justify-between">
        {ROWS.map((row, index) => (
          <div key={row} className="flex justify-center gap-[5px]">
            {index === 2 ? <Key wide>⇧</Key> : null}
            {row.split("").map((letter) => (
              <Key key={letter} down={pressed === letter}>
                {letter}
              </Key>
            ))}
            {index === 2 ? <Key wide>⌫</Key> : null}
          </div>
        ))}
        <div className="flex gap-[5px] px-[2px]">
          <Key wide>123</Key>
          <span className={`flex h-[38px] flex-1 items-center justify-center rounded-[5px] text-[13px] text-ink shadow-[0_1px_0_#898A8D] ${pressed === "space" ? "bg-[#B4B7BE]" : "bg-white"}`}>
            space
          </span>
          <Key wide>return</Key>
        </div>
      </div>
    </div>
  )
}

function Key({ children, wide = false, down = false }: { children: ReactNode; wide?: boolean; down?: boolean }) {
  return (
    <span
      className={`flex h-[38px] items-center justify-center rounded-[5px] text-ink shadow-[0_1px_0_#898A8D] ${
        wide ? "w-[40px] bg-[#ABB0BA] text-[12px]" : "w-[24px] text-[17px]"
      } ${!wide ? (down ? "bg-[#B4B7BE]" : "bg-white") : ""}`}
    >
      {children}
    </span>
  )
}

export function StaticThread({
  title,
  people,
  messages,
}: {
  title: string
  people: { letter: string; tone: string }[]
  messages: { from: "you" | "them"; text: string; label?: string }[]
}) {
  return (
    <div className="flex h-full flex-col bg-white">
      <div className="bg-[#F7F7F8]">
        <StatusBar />
        <ThreadHeader title={title} people={people} />
      </div>
      <div className="flex flex-1 flex-col gap-2 overflow-hidden px-3 pt-3">
        {messages.map((message) => (
          <Bubble key={message.text} from={message.from} label={message.label}>
            {message.text}
          </Bubble>
        ))}
      </div>
      <ComposeBar />
      <div className="flex h-[22px] items-start justify-center bg-white">
        <span className="h-[5px] w-[120px] rounded-full bg-ink" />
      </div>
    </div>
  )
}

export const TONES = {
  you: "#5B4BFF",
  stan: "#6E5CFF",
  luke: "#2E2A6B",
  davies: "#8B7CFF",
}

const DUMMY = motionValue("")
