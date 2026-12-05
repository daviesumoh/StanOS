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
  const store = getStore()
  const session = tokenUserId ? null : await currentUser()
  const user = tokenUserId
    ? store.findUserById(tokenUserId)
    : session
      ? await linkMessagingAccount(session)
      : null
  if (!user) return fail(request, provider, "Log in, or open the connect link StanOS texted you.")

  if (provider === "export") {
    const file = form.get("file")
    if (!(file instanceof File) || file.size === 0) return fail(request, provider, "Choose an export file.")
    if (file.size > MAX_EXPORT_BYTES) return fail(request, provider, "That export is larger than 20MB.")
    const dir = path.join(process.cwd(), "data", "exports", user.id)
    await mkdir(dir, { recursive: true })
    const filename = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "export"}`
    await writeFile(path.join(dir, filename), Buffer.from(await file.arrayBuffer()))
    return done(request, "export")
  }

  if (!externalId) return fail(request, provider, "Add the connection id or store link.")
  if (!ACCOUNT_PROVIDERS.has(provider)) return fail(request, provider, "That connection isn't supported.")
  store.upsertAccount({ userId: user.id, provider, externalId })
  return done(request, provider)
}

function wantsJson(request: Request) {
  return (request.headers.get("accept") ?? "").includes("application/json")
}

function done(request: Request, provider: string) {
  if (wantsJson(request)) return Response.json({ ok: true, provider })
  return Response.redirect(new URL(`/connect?saved=${encodeURIComponent(provider)}`, request.url), 303)
}

function fail(request: Request, provider: string, error: string) {
  if (wantsJson(request)) return Response.json({ error }, { status: 400 })
  const back = provider === "export" ? "/connect/export" : provider === "stan" ? "/connect/stan" : "/connect/x"
  const url = new URL(back, request.url)
  url.searchParams.set("error", error)
  return Response.redirect(url, 303)
}
