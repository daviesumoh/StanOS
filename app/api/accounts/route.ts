import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { getStore } from "@/lib/db/memory"

export async function POST(request: Request) {
  const form = await request.formData()
  const provider = String(form.get("provider") ?? "")
  const phone = String(form.get("phone") ?? "")
  const externalId = String(form.get("external_id") ?? "")
  if (!provider || !phone) return Response.json({ error: "phone and provider are required" }, { status: 400 })
  const store = getStore()
  const user = store.findUserByPhone(phone)
  if (!user) return Response.json({ error: "text the Linq number before connecting an account" }, { status: 404 })

  if (provider === "export") {
    const file = form.get("file")
    if (!(file instanceof File)) return Response.json({ error: "choose an export file" }, { status: 400 })
    const dir = path.join(process.cwd(), "data", "exports", user.id)
    await mkdir(dir, { recursive: true })
    const filename = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "export"
    await writeFile(path.join(dir, filename), Buffer.from(await file.arrayBuffer()))
    store.upsertAccount({ userId: user.id, provider: "export", externalId: filename })
    return Response.json({ ok: true, provider: "export" })
  }

  if (!externalId) return Response.json({ error: "external_id is required" }, { status: 400 })
  store.upsertAccount({ userId: user.id, provider, externalId })
  return Response.json({ ok: true, provider })
}
