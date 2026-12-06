"use client"

import Link from "next/link"
import { useCallback, useRef, useState } from "react"
import { ArrowUpRight, AtSign, ChevronLeft, ChevronRight, Map as MapIcon, MapPin, Sparkles, Users, Waypoints } from "lucide-react"
import type { AccountPerson } from "@/lib/account/activity"
import { Avatar, EmptyState, SearchField, useListKeys } from "@/components/ui/workspace"

export function PeopleView({ people, selected }: { people: AccountPerson[]; selected?: string }) {
  const [picked, setPicked] = useState(selected || people[0]?.id || "")
  const [query, setQuery] = useState("")
  const [showList, setShowList] = useState(!selected)
  const searchRef = useRef<HTMLInputElement>(null)
  const shown = people.filter((item) => `${item.name} ${item.line} ${item.handle}`.toLowerCase().includes(query.trim().toLowerCase()))
  const unavailable = Boolean(picked) && !people.some((item) => item.id === picked)
  const person = shown.find((item) => item.id === picked) ?? (query.trim() || !unavailable ? shown[0] : undefined)
  const pick = useCallback((id: string) => {
    setPicked(id)
    setShowList(false)
  }, [])
  useListKeys({ ids: shown.map((item) => item.id), current: person?.id, onPick: pick, searchRef })

  return <div className="flex min-h-0 min-w-0 flex-1">
    <section className={`${showList ? "flex" : "hidden"} list-pane md:flex`} aria-label="People">
      <header className="pane-header">
        <h1>People</h1>
        {people.length ? <span className="count">{people.length}</span> : null}
      </header>
      <div className="px-3 pb-2">
        <SearchField inputRef={searchRef} value={query} onChange={setQuery} label="Search people" placeholder="Search people" />
      </div>
      <div className="list-scroll">
        {shown.length ? <ul className="flex flex-col gap-px">
          {shown.map((item) => <li key={item.id}>
            <button type="button" data-row-id={item.id} className="list-row items-center" data-selected={item.id === person?.id} aria-current={item.id === person?.id ? "true" : undefined} onClick={() => pick(item.id)}>
              <Avatar name={item.name} size={32} />
              <span className="min-w-0 flex-1">
                <span className="list-row-name block">{item.name}</span>
                <span className="block truncate text-[12px] text-mute">{roleLine(item)}</span>
              </span>
            </button>
          </li>)}
        </ul> : people.length
          ? <EmptyState icon={Users} title="No matches">Try another name, role, or handle.</EmptyState>
          : <EmptyState icon={Users} title="No people yet">Your imported contacts and people from introductions will appear here.</EmptyState>}
      </div>
    </section>

    {person ? <section className={`${showList ? "hidden" : "flex"} profile-pane min-h-0 min-w-0 flex-1 flex-col md:flex`}>
      <header className="detail-header">
        <button type="button" onClick={() => setShowList(true)} className="icon-btn -ml-1 md:hidden" aria-label="Back to people"><ChevronLeft /></button>
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
          <span className="text-mute max-md:hidden">People</span>
          <ChevronRight className="size-3.5 shrink-0 text-faint max-md:hidden" aria-hidden />
          <span className="truncate font-medium text-ink">{person.name}</span>
        </nav>
        <Link href={`/graph?person=${encodeURIComponent(person.id)}`} className="icon-btn md:w-auto md:gap-1.5 md:px-2" aria-label="View on map"><MapIcon /><span className="max-md:sr-only">View on map</span></Link>
      </header>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
        <div key={person.id} className="profile-body msg">
          <Avatar name={person.name} size={56} />
          <h1 className="profile-name">{person.name}</h1>
          <p className="profile-line">{roleLine(person)}</p>

          {person.city || person.handle || person.audience ? <section className="mt-8">
            <h2 className="section-title">About</h2>
            <dl className="prop-list">
              {person.city ? <div className="prop-row"><dt><MapPin />Location</dt><dd>{person.city}</dd></div> : null}
              {person.handle ? <div className="prop-row"><dt><AtSign />{person.platform || "Profile"}</dt><dd>{person.profileUrl ? <a href={person.profileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1">{person.handle}<ArrowUpRight className="size-3 text-faint" aria-hidden /></a> : person.handle}</dd></div> : null}
              {person.audience ? <div className="prop-row"><dt><Sparkles />Audience</dt><dd>{person.audience}</dd></div> : null}
            </dl>
          </section> : null}

          {person.tie ? <section className="mt-9">
            <h2 className="section-title">Introduction route</h2>
            <div className="card">
              <p className="card-body flex gap-2.5"><Waypoints className="mt-1 size-3.5 shrink-0 text-brand" aria-hidden /><span>{person.tie}</span></p>
              <div className="card-actions">
                <Link href={`/graph?person=${encodeURIComponent(person.id)}`} className="btn btn-secondary btn-sm"><MapIcon />Explore this connection</Link>
              </div>
            </div>
          </section> : null}

          {person.source ? <details className="evidence mt-6"><summary><ChevronRight aria-hidden />Connection evidence</summary><p className="mt-3 text-[13px] leading-[1.6] text-ink-soft">{person.source}</p></details> : null}
        </div>
      </div>
    </section> : <section className={`${showList ? "hidden" : "flex"} profile-pane min-w-0 flex-1 flex-col md:flex`}>
      <header className="detail-header md:hidden">
        <button type="button" onClick={() => setShowList(true)} className="icon-btn" aria-label="Back to people"><ChevronLeft /></button>
      </header>
      <div className="welcome">
        <div className="welcome-inner text-center">
          <span className="welcome-mark"><Users className="size-[18px] text-brand" strokeWidth={1.75} /></span>
          <h2>{unavailable && !query.trim() ? "Person unavailable" : "Your people, in one place"}</h2>
          <p className="welcome-lede">{query ? "Try another name, role, or handle to find who you're looking for." : unavailable ? "This person is no longer in your network. Choose someone from People or connect a source to import your contacts." : "Your imported contacts and introduction profiles appear here, with the context behind each connection."}</p>
          <Link href="/inbox?view=stan" className="btn btn-secondary mt-6">Ask StanOS</Link>
        </div>
      </div>
    </section>}
  </div>
}

function roleLine(person: AccountPerson) {
  return person.line.replace(` · ${person.handle}`, "")
}
