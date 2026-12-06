import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

export default async function GraphPage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  const person = (await searchParams).person
  redirect(person ? `/network?person=${encodeURIComponent(person)}` : "/network")
}
