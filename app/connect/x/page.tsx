import { ConnectForm } from "@/components/ui/ConnectForm"
import { FormError, SubmitButton } from "@/components/ui/connect-fields"
import { composioOn } from "@/lib/sync/composio"

export default async function ConnectXPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams
  const ready = composioOn()
  return (
    <ConnectForm title="Connect X" lede="Authorize your X account to help StanOS find people and introduction routes. Messages require your approval.">
      <FormError>{error}</FormError>
      {ready ? <>
        <form action="/api/accounts/x/connect" method="post" className="flex flex-col gap-4">
          <input type="hidden" name="token" value={token ?? ""} />
          <SubmitButton pending="Opening X…">Continue to X</SubmitButton>
        </form>
        <p className="field-hint">You&apos;ll approve access on X, then return here. StanOS never sends a message without your yes.</p>
      </> : <p className="text-[13px] leading-[1.55] text-mute">X connection is currently unavailable. You can still add your profile or import another network.</p>}
    </ConnectForm>
  )
}
