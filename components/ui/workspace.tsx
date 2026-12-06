"use client"

import { Search, type LucideIcon } from "lucide-react"
import { useEffect, type CSSProperties, type ReactNode, type RefObject } from "react"

const HUES = [264, 222, 330, 152, 32, 192, 352, 84, 290, 12]

export function initialsOf(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join("").toUpperCase() || "?"
}

export function hueOf(name: string) {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return HUES[hash % HUES.length]
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const style = { "--hue": hueOf(name), width: size, height: size, fontSize: Math.round(size * 0.375) } as CSSProperties
  return <span aria-hidden className="avatar" style={style}>{initialsOf(name)}</span>
}

import type { Tone as ThreadTone } from "@/lib/account/thread-tone"

export type Tone = ThreadTone

export function StatusBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className="badge" data-tone={tone}><span className="status-dot" />{children}</span>
}

export function SearchField({ inputRef, value, onChange, label, placeholder }: {
  inputRef: RefObject<HTMLInputElement | null>
  value: string
  onChange: (value: string) => void
  label: string
  placeholder: string
}) {
  return (
    <label className="search-field">
      <Search className="size-3.5 shrink-0" strokeWidth={1.9} />
      <input
        ref={inputRef}
        aria-label={label}
        enterKeyHint="search"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onChange("")
            event.currentTarget.blur()
          }
        }}
      />
      <kbd className="kbd max-md:hidden" aria-hidden>/</kbd>
    </label>
  )
}

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon /></span>
      <p className="empty-title">{title}</p>
      {children ? <p className="empty-text">{children}</p> : null}
    </div>
  )
}

/** "/" focuses search; ↑/↓ and j/k move through the list when nothing editable has focus. */
export function useListKeys({ ids, current, onPick, searchRef }: {
  ids: string[]
  current: string | undefined
  onPick: (id: string) => void
  searchRef: RefObject<HTMLInputElement | null>
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='menu'], [role='dialog']")) return
      if (event.key === "/") {
        event.preventDefault()
        searchRef.current?.focus()
        return
      }
      const step = event.key === "ArrowDown" || event.key === "j" ? 1 : event.key === "ArrowUp" || event.key === "k" ? -1 : 0
      if (!step || !ids.length) return
      // Arrows also scroll the page, so they only move the selection while focus is in the list itself.
      if (event.key.startsWith("Arrow") && !target?.closest(".list-pane")) return
      event.preventDefault()
      const index = current ? ids.indexOf(current) : -1
      const next = ids[Math.min(ids.length - 1, Math.max(0, index + step))]
      if (!next) return
      onPick(next)
      document.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [ids, current, onPick, searchRef])
}
