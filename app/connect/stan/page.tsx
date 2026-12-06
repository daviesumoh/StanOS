import { ConnectForm } from "@/components/ui/ConnectForm"
import { FormError, SubmitButton } from "@/components/ui/connect-fields"

export default async function ConnectStanPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams
  return (
    <ConnectForm title="Add your Stan store" lede="Paste your store link so StanOS can refer to your offerings in collaboration requests.">
      <FormError>{error}</FormError>
      <form action="/api/accounts" method="post" className="flex flex-col gap-4">
        <input type="hidden" name="provider" value="stan" />
        <input type="hidden" name="token" value={token ?? ""} />
        <div>
          <label htmlFor="store" className="field-label">Store link</label>
          <input id="store" name="external_id" placeholder="stan.store/yourname" required autoComplete="url" inputMode="url" autoCapitalize="none" spellCheck={false} className="field-input" />
        </div>
        <SubmitButton pending="Checking your store…">Save</SubmitButton>
      </form>
      <p className="field-hint">StanOS reads your public store page to see what you offer.</p>
    </ConnectForm>
  )
}
