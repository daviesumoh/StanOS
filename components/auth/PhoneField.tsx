"use client"

import { ChevronDown } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { COUNTRY_CODES, composePhone, countryByIso, countryFlag, splitPhone } from "@/lib/auth/country-codes"
import { cn } from "@/lib/utils"

export function PhoneField({
  id,
  value,
  onChange,
}: {
  id: string
  value: string
  onChange: (phone: string) => void
}) {
  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const initial = splitPhone(value)
  const [iso, setIso] = useState(initial.iso)
  const [national, setNational] = useState(initial.national)
  const [open, setOpen] = useState(false)
  const country = countryByIso(iso)

  useEffect(() => {
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", onPointer)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", onPointer)
      document.removeEventListener("keydown", onKey)
    }
  }, [])

  function choose(nextIso: string) {
    setIso(nextIso)
    setOpen(false)
    onChange(composePhone(nextIso, national))
  }

  return (
    <div ref={rootRef} className="flex gap-2">
      <div className="relative shrink-0">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label="Country code"
          className="pressable flex h-11 items-center gap-1.5 rounded-xl border border-input bg-card px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          onClick={() => setOpen((current) => !current)}
        >
          <span aria-hidden>{countryFlag(country.iso)}</span>
          <span>+{country.dial}</span>
          <ChevronDown className={cn("size-4 text-mute transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]", open && "rotate-180")} />
        </button>
        <ul
            id={listId}
            role="listbox"
            aria-label="Country code"
            data-open={open ? "true" : "false"}
            data-side="top"
            inert={open ? undefined : true}
            className="dropdown-pop absolute bottom-12 left-0 z-20 max-h-64 w-[min(16rem,calc(100vw-2.5rem))] overflow-auto rounded-xl border border-line bg-card py-1 shadow-lg"
          >
            {COUNTRY_CODES.map((item) => {
              const selected = item.iso === iso
              return (
                <li key={item.iso} role="option" aria-selected={selected}>
                  <button
                    type="button"
                    className={cn(
                      "flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-stage",
                      selected && "bg-stage",
                    )}
                    onClick={() => choose(item.iso)}
                  >
                    <span>
                      <span aria-hidden className="mr-2">
                        {countryFlag(item.iso)}
                      </span>
                      {item.name}
                    </span>
                    <span className="text-mute">+{item.dial}</span>
                  </button>
                </li>
              )
            })}
          </ul>
      </div>
      <Input
        id={id}
        inputMode="tel"
        autoComplete="tel-national"
        value={national}
        placeholder="205 555 0123"
        required
        onChange={(event) => {
          const next = event.target.value
          setNational(next)
          onChange(composePhone(iso, next))
        }}
      />
    </div>
  )
}
