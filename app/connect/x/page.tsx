import { redirect } from "next/navigation"

export default async function ConnectXPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  redirect(error ? `/connect?error=${encodeURIComponent(error)}` : "/connect")
}
