import { ConnectForm } from "@/components/ui/ConnectForm"
import { FormError, SubmitButton } from "@/components/ui/connect-fields"

export default async function ConnectApplePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  return (
    <ConnectForm title="Add Apple Calendar" lede="Share a calendar as a public link and paste it here. StanOS reads upcoming events and who's in them.">
      <FormError>{error}</FormError>
      <ol className="mb-4 list-decimal pl-5 text-[13px] leading-[1.6] text-mute">
        <li>On iPhone: Calendar → Calendars → tap ⓘ next to a calendar. On Mac: Calendar → right-click a calendar → Share Calendar.</li>
        <li>Turn on <b>Public Calendar</b> and tap <b>Share Link</b> → Copy.</li>
        <li>Paste it below. Have more than one? Add each one.</li>
      </ol>
      <form action="/api/accounts/ics" method="post" className="flex flex-col gap-3">
        <input name="url" placeholder="webcal://p01-caldav.icloud.com/published/2/…" required autoCapitalize="off" autoCorrect="off" className="rounded-full border border-line px-4 py-2.5 text-[14px] outline-none" />
        <SubmitButton pending="Reading calendar…">Add calendar</SubmitButton>
      </form>
      <p className="field-hint mt-3">Anyone with a public link can see that calendar&apos;s events, so share only calendars you&apos;re fine with. For Apple contacts, export them from Contacts and upload the file on the Connections page.</p>
    </ConnectForm>
  )
}
