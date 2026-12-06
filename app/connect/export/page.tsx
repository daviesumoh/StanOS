import { ConnectForm } from "@/components/ui/ConnectForm"
import { FilePicker, FormError, SubmitButton } from "@/components/ui/connect-fields"

const SOURCES: Record<string, { title: string; lede: string; hint: string; accept?: string }> = {
  instagram: {
    title: "Import Instagram",
    lede: "StanOS reads who you follow and who follows you to find warm routes.",
    hint: "In Instagram, open Accounts Center, then Your information and permissions, then Download your information. Choose JSON format, then upload the .zip as is.",
    accept: ".zip,.json",
  },
  linkedin: {
    title: "Import LinkedIn",
    lede: "StanOS uses your connections to find who can introduce you.",
    hint: "On LinkedIn, open Settings, then Data privacy, then Get a copy of your data. Pick Connections and upload the Connections.csv file or the .zip.",
    accept: ".zip,.csv",
  },
  contacts: {
    title: "Add contacts",
    lede: "People you already know, with their numbers, make the strongest routes.",
    hint: "Export your contacts as a .vcf file from the Contacts app or Google Contacts, then upload it here.",
    accept: ".vcf,.zip",
  },
}

const GENERIC = {
  title: "Upload an export",
  lede: "Add a network export so StanOS can find introduction routes through people you know.",
  hint: "Works with Instagram (.zip, JSON format), LinkedIn Connections.csv, and contacts (.vcf). Files are capped at 20MB and are read, not stored.",
  accept: undefined,
}

export default async function ExportPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string; source?: string }> }) {
  const { token, error, source } = await searchParams
  const copy = (source && Object.hasOwn(SOURCES, source) && SOURCES[source]) || GENERIC
  return (
    <ConnectForm title={copy.title} lede={copy.lede}>
      <FormError>{error}</FormError>
      <form action="/api/accounts" method="post" encType="multipart/form-data" className="flex flex-col gap-4">
        <input type="hidden" name="provider" value="export" />
        <input type="hidden" name="token" value={token ?? ""} />
        <input type="hidden" name="source" value={source ?? ""} />
        <FilePicker name="file" accept={copy.accept} />
        <SubmitButton pending="Importing…">Import</SubmitButton>
      </form>
      <p className="field-hint">{copy.hint} Files are capped at 20MB.</p>
    </ConnectForm>
  )
}
