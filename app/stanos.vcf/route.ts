import { contactCard } from "@/lib/linq/contact-card"

export const dynamic = "force-static"

export function GET() {
  return new Response(contactCard(), {
    headers: {
      "content-type": "text/vcard; charset=utf-8",
      "content-disposition": 'attachment; filename="StanOS.vcf"',
      "cache-control": "public, max-age=3600",
    },
  })
}
