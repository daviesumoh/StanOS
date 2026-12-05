import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { connectSecret, verifyConnectToken } from "@/lib/connect-token"
import { getStore } from "@/lib/db/memory"

const MAX_EXPORT_BYTES = 20 * 1024 * 1024
const ACCOUNT_PROVIDERS = new Set(["x", "gmail", "stan", "kernel:luma", "kernel:linkedin", "kernel:instagram"])

export async function POST(request: Request) {
  const form = await request.formData()
  const provider = String(form.get("provider") ?? "")
  const token = String(form.get("token") ?? "")
  const externalId = String(form.get("external_id") ?? "")
  if (provider !== "export" && !ACCOUNT_PROVIDERS.has(provider)) return Response.json({ error: "unknown provider" }, { status: 400 })
  const secret = connectSecret()
  const userId = secret ? verifyConnectToken(token, secret) : null
  if (!userId) return Response.json({ error: "connect link is missing or expired" }, { status: 401 })
  const store = getStore()
  const user = store.findUserById(userId)
  if (!user) return Response.json({ error: "text the Linq number before connecting an account" }, { status: 404 })

  if (provider === "export") {
    const file = form.get("file")
    if (!(file instanceof File)) return Response.json({ error: "choose an export file" }, { status: 400 })
    if (file.size > MAX_EXPORT_BYTES) return Response.json({ error: "export is larger than 20MB" }, { status: 413 })
    const dir = path.join(process.cwd(), "data", "exports", user.id)
    await mkdir(dir, { recursive: true })
    const filename = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "export"}`
    await writeFile(path.join(dir, filename), Buffer.from(await file.arrayBuffer()))
    return Response.json({ ok: true, provider: "export", stored: "file" })
  }

  if (!externalId) return Response.json({ error: "external_id is required" }, { status: 400 })
  if (!ACCOUNT_PROVIDERS.has(provider)) return Response.json({ error: "unknown provider" }, { status: 400 })
  store.upsertAccount({ userId: user.id, provider, externalId })
  return Response.json({ ok: true, provider })
}
