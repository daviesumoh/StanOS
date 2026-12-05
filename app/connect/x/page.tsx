import { ConnectForm } from "@/components/ui/ConnectForm"

export default async function ConnectXPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams
  const href = process.env.COMPOSIO_X_CONNECT_URL ?? "https://app.composio.dev"
  return (
    <ConnectForm title="Connect X" lede="Open the Composio page, approve StanOS, then paste the connection id.">
      {error ? <p className="mb-3 text-[13px] text-destructive">{error}</p> : null}
      <a href={href} className="text-[14px] font-semibold text-imessage">
        Composio connect
      </a>
      <form action="/api/accounts" method="post" className="mt-5 flex flex-col gap-3">
        <input type="hidden" name="provider" value="x" />
        <input type="hidden" name="token" value={token ?? ""} />
        <input name="external_id" placeholder="connection id" required className="rounded-full border border-line px-4 py-2.5 text-[14px] outline-none" />
        <button type="submit" className="pressable rounded-full bg-imessage py-2.5 text-[14px] font-semibold text-white">
          Save
        </button>
      </form>
    </ConnectForm>
  )
}
