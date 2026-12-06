import Link from "next/link"
import { ChevronLeft, ChevronRight, Waypoints } from "lucide-react"
import { NetworkGraph } from "@/components/ui/NetworkGraph"
import type { GraphNode, GraphEdge } from "@/components/ui/graph-data"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export default async function GraphPage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  const { user, activity } = await loadSignedInActivity("/graph")
  const selected = (await searchParams).person
  const threads = activity.threads.filter((thread) => thread.personId && (!selected || thread.personId === selected || thread.friendId === selected))
  const ids = new Set(threads.flatMap((thread) => [thread.personId, thread.friendId].filter((id): id is string => Boolean(id))))
  const people = activity.people.filter((person) => ids.has(person.id))
  const selectedName = selected ? activity.people.find((person) => person.id === selected)?.name : undefined
  const nodes: GraphNode[] = [
    { id: "you", name: user.profile.name || "You", line: "You", x: 480, y: 410, tone: "#5B4BFF", take: "", path: [], strength: "", action: "Open", self: true, about: "Your introductions", city: "", platform: "", handle: "", followers: null },
    ...people.map((person, index) => {
      const angle = (index / Math.max(people.length, 1)) * Math.PI * 2 - Math.PI / 2
      return { id: person.id, name: person.name, line: person.line, x: 480 + Math.cos(angle) * 265, y: 410 + Math.sin(angle) * 265, tone: person.tone, take: person.tie, path: [], strength: "", action: "Open", about: person.line, audience: person.audience, city: person.city, platform: person.platform, handle: person.handle, followers: null }
    }),
  ]
  const edges: GraphEdge[] = []
  const addEdge = (a: string, b: string, label: string) => {
    if (!edges.some((edge) => edge.a === a && edge.b === b)) edges.push({ a, b, label })
  }
  for (const thread of threads) {
    if (!thread.personId) continue
    if (thread.friendId) {
      addEdge("you", thread.friendId, "Through")
      addEdge(thread.friendId, thread.personId, "Suggested route")
    } else addEdge("you", thread.personId, "Direct ask")
  }
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="detail-header">
        <Link href={selected ? `/people?person=${encodeURIComponent(selected)}` : "/people"} className="icon-btn -ml-1" aria-label="Back to people"><ChevronLeft /></Link>
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
          <Link href="/people" className="text-mute hover:text-ink">People</Link>
          <ChevronRight className="size-3.5 shrink-0 text-faint" aria-hidden />
          <h1 className="truncate font-medium text-ink">{selectedName ? `Route to ${selectedName}` : "Introduction routes"}</h1>
        </nav>
      </header>
      {people.length ? <NetworkGraph nodes={nodes} edges={edges} selected={selected} /> : <div className="welcome"><div className="welcome-inner text-center"><span className="welcome-mark"><Waypoints className="size-[18px] text-brand" strokeWidth={1.75} /></span><h2>No routes to show yet</h2><p className="welcome-lede">Introduction routes appear here once StanOS finds a path to someone.</p></div></div>}
    </section>
  )
}
