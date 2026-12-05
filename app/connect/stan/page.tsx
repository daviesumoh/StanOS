import { ConnectForm } from "@/components/ui/ConnectForm"

export default async function ConnectStanPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams
  return (
    <ConnectForm title="Connect Stan" lede="Paste your Stan store link. This page only works from the link StanOS texted you.">
      {error ? <p className="mb-3 text-[13px] text-destructive">{error}</p> : null}
      <form action="/api/accounts" method="post" className="flex flex-col gap-3">
        <input type="hidden" name="provider" value="stan" />
        <input type="hidden" name="token" value={token ?? ""} />
        <input name="external_id" placeholder="https://stan.store/you" required className="rounded-full border border-line px-4 py-2.5 text-[14px] outline-none" />
        <button type="submit" className="pressable rounded-full bg-imessage py-2.5 text-[14px] font-semibold text-white">
          Save
        </button>
      </form>
    </ConnectForm>
  )
}
