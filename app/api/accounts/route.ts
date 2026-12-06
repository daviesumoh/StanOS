import { publicAppUrl } from "@/lib/public-url"
import { connectProblem, linkMessagingAccount } from "@/lib/account/activity"
import { currentUser } from "@/lib/auth/cookie"
import { connectSecret, verifyConnectToken } from "@/lib/connect-token"
import { getStore } from "@/lib/db/memory"
import { importExport } from "@/lib/ingest/upload"
import { connectStan } from "@/lib/stan/links"
import { readStore, storeUrl } from "@/lib/stan/store-offerings"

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
  if (provider === "x") {
    if (!browserForm(request)) return Response.json({ error: "Use the X authorization flow." }, { status: 400 })
    return Response.redirect(publicAppUrl("/connect", request.url), 303)
  }
  const store = getStore()
  const session = tokenUserId ? null : await currentUser()
  const user = tokenUserId
    ? await store.findUserById(tokenUserId)
    : session
      ? await linkMessagingAccount(session)
      : null
  if (!user) {
    const problem = session ? connectProblem(session) : null
    if (problem) {
      if (!browserForm(request)) return Response.json({ error: problem }, { status: 403 })
      return fail(request, provider, problem, form)
    }
    const missing = "connect link is missing or expired"
    if (!browserForm(request)) return Response.json({ error: missing }, { status: 401 })
    return fail(request, provider, "Log in, or open the connect link StanOS texted you.", form)
  }

  if (provider === "export") {
    const file = form.get("file")
    if (!(file instanceof File) || file.size === 0) {
      if (!browserForm(request)) return Response.json({ error: "choose an export file" }, { status: 400 })
      return fail(request, provider, "Choose an export file.", form)
    }
    if (file.size > MAX_EXPORT_BYTES) {
      if (!browserForm(request)) return Response.json({ error: "export is larger than 20MB" }, { status: 413 })
      return fail(request, provider, "That export is larger than 20MB.", form)
    }
    const handles = (await store.listHandles(user.person_id)).map((handle) => ({ platform: handle.platform, handle: handle.handle }))
    const result = importExport({ id: user.id, person_id: user.person_id, phone: user.phone, name: user.name, handles }, file.name, new Uint8Array(await file.arrayBuffer()))
    if (!result.ok) {
      if (!browserForm(request)) return Response.json({ error: result.error }, { status: 422 })
      return fail(request, provider, result.error, form)
    }
    for (const kind of result.kinds) await store.upsertAccount({ userId: user.id, provider: `import:${kind}`, externalId: String(result.byKind[kind] ?? 0) })
    if (!browserForm(request)) return Response.json({ ok: true, provider: "export", kinds: result.kinds, people: result.people })
    return done(request, "export", { people: String(result.people), from: result.kinds.join(",") })
  }

  if (!externalId) {
    if (!browserForm(request)) return Response.json({ error: "external_id is required" }, { status: 400 })
    return fail(request, provider, "Add the connection id or store link.", form)
  }
  if (!ACCOUNT_PROVIDERS.has(provider)) return Response.json({ error: "unknown provider" }, { status: 400 })
  if (provider === "stan") {
    const url = storeUrl(externalId)
    const read = url ? await readStore(url) : null
    const problem = !url
      ? "That isn't a Stan store link. It looks like stan.store/yourname."
      : read && !read.ok && read.reason === "not_found" ? `There's no Stan store at ${url.replace("https://", "")}. Check the username.` : null
    if (problem) {
      if (!browserForm(request)) return Response.json({ error: problem }, { status: 422 })
      return fail(request, provider, problem, form)
    }
    await store.upsertAccount({ userId: user.id, provider, externalId: url! })
    // Texted commands ("my stan", "send Maya my … link") read their own copy of the store, so fill it too.
    if (read?.ok) await connectStan(user, url!, new Date()).catch(() => undefined)
    if (!browserForm(request)) return Response.json({ ok: true, provider, offerings: read?.ok ? read.offerings.length : null })
    return done(request, provider, read?.ok ? { offerings: String(read.offerings.length) } : {})
  }
  await store.upsertAccount({ userId: user.id, provider, externalId })
  if (!browserForm(request)) return Response.json({ ok: true, provider })
  return done(request, provider)
}

function browserForm(request: Request) {
  return (request.headers.get("accept") ?? "").includes("text/html")
}

function done(request: Request, provider: string, detail: Record<string, string> = {}) {
  const url = publicAppUrl("/connect", request.url)
  url.searchParams.set("saved", provider)
  for (const [key, value] of Object.entries(detail)) url.searchParams.set(key, value)
  return Response.redirect(url, 303)
}

function fail(request: Request, provider: string, error: string, form: FormData) {
  const back = "/connect"
  const url = publicAppUrl(back, request.url)
  url.searchParams.set("error", error)
  for (const key of ["token", "source"]) {
    const value = String(form.get(key) ?? "")
    if (key === "source" && !["instagram", "linkedin", "contacts"].includes(value)) continue
    if (value) url.searchParams.set(key, value)
  }
  return Response.redirect(url, 303)
}
