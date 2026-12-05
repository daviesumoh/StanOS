import { ConnectForm } from "@/components/ui/ConnectForm"

export default async function ExportPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams
  return (
    <ConnectForm title="Upload an export" lede="Instagram export, LinkedIn CSV, or contacts. Files are capped at 20MB.">
      {error ? <p className="mb-3 text-[13px] text-destructive">{error}</p> : null}
      <form action="/api/accounts" method="post" encType="multipart/form-data" className="flex flex-col gap-3">
        <input type="hidden" name="provider" value="export" />
        <input type="hidden" name="token" value={token ?? ""} />
        <input name="file" type="file" required className="text-[14px] text-mute" />
        <button type="submit" className="pressable rounded-full bg-imessage py-2.5 text-[14px] font-semibold text-white">
          Upload
        </button>
      </form>
    </ConnectForm>
  )
}
