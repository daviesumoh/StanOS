import Link from "next/link"
import { ChevronLeft, ChevronRight, Waypoints } from "lucide-react"
import { NetworkGraph } from "@/components/ui/NetworkGraph"
import { buildGraph } from "@/components/ui/graph-data"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export default async function GraphPage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  const { user, activity } = await loadSignedInActivity("/graph")
  const selected = (await searchParams).person
  const graph = buildGraph(activity.threads, activity.people, user.profile.name)
  const selectedName = selected ? graph.nodes.find((node) => node.id === selected)?.name : undefined
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="detail-header">
        <Link href={selectedName ? `/people?person=${encodeURIComponent(selected as string)}` : "/people"} className="icon-btn -ml-1" aria-label="Back to people"><ChevronLeft /></Link>
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
          <Link href="/people" className="text-mute hover:text-ink">People</Link>
          <ChevronRight className="size-3.5 shrink-0 text-faint" aria-hidden />
          <h1 className="truncate font-medium text-ink">{selectedName ? `Route to ${selectedName}` : "Introduction map"}</h1>
        </nav>
      </header>
      {graph.nodes.length > 1
        ? <NetworkGraph nodes={graph.nodes} edges={graph.edges} counts={graph.counts} selected={selectedName ? selected : undefined} />
        : <div className="welcome"><div className="welcome-inner text-center"><span className="welcome-mark"><Waypoints className="size-[18px] text-brand" strokeWidth={1.75} /></span><h2>No routes to show yet</h2><p className="welcome-lede">Introduction routes appear here once StanOS finds a path to someone.</p></div></div>}
    </section>
  )
}
