"use client"

import Link from "next/link"
import { useState } from "react"
import type { AccountPerson } from "@/lib/account/activity"
import { Avatar } from "@/components/ui/Shell"

export function PeopleView({ people, selected }: { people: AccountPerson[]; selected?: string }) {
  const [picked, setPicked] = useState(selected && people.some((person) => person.id === selected) ? selected : people[0]?.id ?? "")
  const [query, setQuery] = useState("")
  const shown = people.filter((item) => item.name.toLowerCase().includes(query.toLowerCase()))
  const person = shown.find((item) => item.id === picked) ?? shown[0]

  return (
    <>
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line px-5 py-3.5">
          <h1 className="text-[15px] font-semibold">People</h1>
          <span className="text-[12px] text-faint">{people.length}</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search"
            className="ml-auto w-52 rounded-full bg-stage px-3.5 py-1.5 text-[13px] outline-none placeholder:text-faint"
          />
        </header>
        <ul className="min-h-0 flex-1 overflow-auto">
          {shown.map((item) => {
            const selected = item.id === person?.id
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => setPicked(item.id)}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left ${selected ? "bg-stage" : "hover:bg-page"}`}
                >
                  <Avatar name={item.name} tone={item.tone} />
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium">{item.name}</span>
                    <span className="block truncate text-[12px] text-mute">{item.line}</span>
                  </span>
                </button>
              </li>
            )
          })}
          {shown.length === 0 ? (
            <li className="px-4 py-10 text-center text-[13px] leading-5 text-mute">
              {people.length === 0 ? (
                <>
                  People from your texts and intros show up here.{" "}
                  <Link href="/inbox?view=stan" className="font-medium text-imessage">
                    Open your thread
                  </Link>
                </>
              ) : (
                "No one matches that name."
              )}
            </li>
          ) : null}
        </ul>
      </section>

      {person ? <aside className="hidden w-[300px] shrink-0 flex-col border-l border-line md:flex">
        <div className="flex flex-col items-center px-4 py-5">
          <span className="flex h-14 w-14 items-center justify-center rounded-full text-[18px] font-semibold text-white" style={{ background: person.tone }}>
            {person.name.slice(0, 1)}
          </span>
          <p className="mt-3 text-[15px] font-semibold">{person.name}</p>
          <p className="text-[12px] text-mute">{person.line}</p>
        </div>
        <dl className="space-y-3 px-4 text-[13px]">
          <Field label="Handle" value={person.handle} />
          <Field label="City" value={person.city} />
          <Field label="Platform" value={person.platform} />
          <Field label="How you know them" value={person.tie} />
          <Field label="Source" value={person.source} />
        </dl>
      </aside> : null}
    </>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  if (!value) return null
  return (
    <div>
      <dt className="text-[11px] text-faint">{label}</dt>
      <dd className="mt-0.5 leading-5">{value}</dd>
    </div>
  )
}
