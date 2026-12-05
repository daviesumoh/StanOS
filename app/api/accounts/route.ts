import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { linkMessagingAccount } from "@/lib/account/activity"
import { currentUser } from "@/lib/auth/cookie"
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
  const tokenUserId = secret && token ? verifyConnectToken(token, secret) : null
  if (token && !tokenUserId) return Response.json({ error: "connect link is missing or expired" }, { status: 401 })
  const store = getStore()
  const session = tokenUserId ? null : await currentUser()
  const user = tokenUserId
    ? store.findUserById(tokenUserId)
    : session
      ? await linkMessagingAccount(session)
      : null
  if (!user) {
    const missing = "connect link is missing or expired"
    if (!browserForm(request)) return Response.json({ error: missing }, { status: 401 })
    return fail(request, provider, "Log in, or open the connect link StanOS texted you.")
  }

  if (provider === "export") {
    const file = form.get("file")
    if (!(file instanceof File) || file.size === 0) {
      if (!browserForm(request)) return Response.json({ error: "choose an export file" }, { status: 400 })
      return fail(request, provider, "Choose an export file.")
    }
    if (file.size > MAX_EXPORT_BYTES) {
      if (!browserForm(request)) return Response.json({ error: "export is larger than 20MB" }, { status: 413 })
      return fail(request, provider, "That export is larger than 20MB.")
    }
    const dir = path.join(process.cwd(), "data", "exports", user.id)
    await mkdir(dir, { recursive: true })
    const filename = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "export"}`
    await writeFile(path.join(dir, filename), Buffer.from(await file.arrayBuffer()))
    if (!browserForm(request)) return Response.json({ ok: true, provider: "export", stored: "file" })
    return done(request, "export")
  }

  if (!externalId) {
    if (!browserForm(request)) return Response.json({ error: "external_id is required" }, { status: 400 })
    return fail(request, provider, "Add the connection id or store link.")
  }
  if (!ACCOUNT_PROVIDERS.has(provider)) return Response.json({ error: "unknown provider" }, { status: 400 })
  store.upsertAccount({ userId: user.id, provider, externalId })
  if (!browserForm(request)) return Response.json({ ok: true, provider })
  return done(request, provider)
}

function browserForm(request: Request) {
  return (request.headers.get("accept") ?? "").includes("text/html")
}

function done(request: Request, provider: string) {
  return Response.redirect(new URL(`/connect?saved=${encodeURIComponent(provider)}`, request.url), 303)
}

function fail(request: Request, provider: string, error: string) {
  const back = provider === "export" ? "/connect/export" : provider === "stan" ? "/connect/stan" : "/connect/x"
  const url = new URL(back, request.url)
  url.searchParams.set("error", error)
  return Response.redirect(url, 303)
}
