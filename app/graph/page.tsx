import Link from "next/link"
import { Shell } from "@/components/ui/Shell"
import { loadSignedInActivity } from "@/lib/account/activity"

export const dynamic = "force-dynamic"

export default async function GraphPage() {
  const { activity } = await loadSignedInActivity("/graph")
  return (
    <Shell counts={activity.counts}>
      <section className="flex min-w-0 flex-1 flex-col overflow-auto px-8 py-8">
        <h1 className="text-[22px] font-semibold tracking-[-0.03em]">Graph</h1>
        {activity.people.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            <div className="max-w-[36ch] text-center">
              <p className="text-[16px] font-semibold">No connections yet</p>
              <p className="mt-2 text-[14px] leading-6 text-mute">People appear here after an intro is underway.</p>
              <Link href="/inbox?view=stan" className="mt-5 inline-flex rounded-full bg-ink px-4 py-2 text-[14px] font-medium text-white">
                Text StanOS
              </Link>
            </div>
          </div>
        ) : (
          <ul className="mt-6 grid gap-3 sm:grid-cols-2">
            {activity.people.map((person) => (
              <li key={person.id}>
                <Link href={`/people?person=${person.id}`} className="block rounded-2xl border border-line px-4 py-3 hover:bg-page">
                  <p className="text-[14px] font-medium">{person.name}</p>
                  <p className="mt-1 text-[12px] leading-5 text-mute">{person.tie || person.line}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Shell>
  )
}
