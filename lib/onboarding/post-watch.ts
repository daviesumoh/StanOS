// Reading a user's own X posts for intros they're already asking for. At sign-up, their last 3
// posts; then once a day, anything newer. The agent reads each post as their words, not a text to
// Moot: a post asking for someone ("who here works at Linq... need that internship") is searched
// and pathed like a request, and a route found is texted to them at a good time as a proposal they
// answer YES or NO. A post that asks for nobody, or has no route, sends nothing.
//
// Own posts only: SocialCrawl's Posts tab has no replies, and reposts are dropped
// (lib/ingest/socialcrawl.ts). One page a day per user: 1 credit.

import { runAgent, type AgentModel } from "@/lib/agent/run"
import type { LiveStore, UserRow } from "@/lib/db/memory"
import { socialcrawlXPosts, type XPost } from "@/lib/ingest/socialcrawl"
import { paidKey } from "@/lib/paid"

export type PostWatchJob = { xPosts: { handle: string; after: string | null } }
export const isPostWatchJob = (p: unknown): p is PostWatchJob =>
  Boolean(p && typeof p === "object" && "xPosts" in p && typeof (p as PostWatchJob).xPosts?.handle === "string")

export const FIRST_READ = 3
/** At most this many new posts are read in a day, newest first: a burst of posts isn't a burst of texts. */
const DAILY_READ = 5
const DAY = 24 * 3_600_000
export const NO_ASK = "NO_ASK"

export type PostReader = (handle: string) => Promise<{ posts: XPost[] }>
/** The agent's proposal for a post, or null when the post asks for nobody or has no route. */
export type PostSuggester = (user: UserRow, post: XPost) => Promise<{ text: string; introId: string } | null>

/** The SocialCrawl reader, or null without SOCIALCRAWL_API_KEY: then nothing is watched. */
export function socialcrawlPostReader(): PostReader | null {
  const apiKey = paidKey("SOCIALCRAWL_API_KEY")
  return apiKey ? (handle) => socialcrawlXPosts(handle, { apiKey, timeoutMs: 60_000 }) : null
}

/** The agent, run on the post alone: its proposal when it found a path, else null. */
export function agentSuggester(store: LiveStore, model?: AgentModel): PostSuggester {
  return async (user, post) => {
    // The post is their ask: a request of its own, so the proposal it gets can be answered YES.
    const request = await store.insertRequest({ userId: user.id, text: `From my X post: ${post.text}`.slice(0, 2000) })
    const { reply, introId } = await runAgent({ store, userId: user.id, chatId: "", thread: [{ role: "user", content: postPrompt(post) }], requestId: request.id, model })
    if (introId && !reply.includes(NO_ASK)) return { text: reply, introId }
    // Nothing to offer: closed, so it doesn't sit among their open requests.
    await store.updateRequest(request.id, { status: "done" })
    return null
  }
}

export async function queuePostWatch(store: LiveStore, userId: string, handle: string, now: Date): Promise<void> {
  const h = handle.replace(/^@/, "").toLowerCase()
  if (!/^\w{1,15}$/.test(h) || !socialcrawlPostReader()) return
  await store.enqueueJob({ kind: "scrape", userId, runAt: now.toISOString(), payload: { xPosts: { handle: h, after: null } } satisfies PostWatchJob })
}

/** X ids grow with time, so a larger id is a newer post. */
const newer = (a: string, b: string) => a.length !== b.length ? a.length > b.length : a > b

/** The posts to read this run: the last 3 on the first run, then up to 5 newer than the last one seen. */
export function postsToRead(posts: XPost[], after: string | null): XPost[] {
  const newest = [...posts].sort((a, b) => (newer(a.id, b.id) ? -1 : 1))
  return after === null ? newest.slice(0, FIRST_READ) : newest.filter((p) => newer(p.id, after)).slice(0, DAILY_READ)
}

/**
 * The next time a suggestion may be texted: 10:00 to 20:00 Toronto time, and not within 30 minutes
 * of the user's last message either way, so it doesn't land mid-conversation or overnight.
 */
export function goodTime(now: Date, lastMessageAt: Date | null): Date {
  let t = new Date(Math.max(now.getTime(), (lastMessageAt?.getTime() ?? 0) + 30 * 60_000))
  const hour = (d: Date) => Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "numeric", hourCycle: "h23" }).format(d))
  for (let i = 0; i < 48 && (hour(t) < 10 || hour(t) >= 20); i++) t = new Date(t.getTime() + 30 * 60_000)
  return t
}

/**
 * One run: read the posts, ask the agent about each (oldest first), queue the first suggestion for
 * a good time, and schedule tomorrow's run after the newest post seen. A failed read is retried
 * tomorrow with the same marker, so no post is skipped.
 */
export async function runPostWatch(
  store: LiveStore, user: UserRow, job: PostWatchJob, now: Date,
  deps: { read: PostReader; suggest: PostSuggester; log?: (line: string) => void },
): Promise<{ read: number; suggested: boolean }> {
  const log = deps.log ?? ((line: string) => console.warn(line))
  const tomorrow = (after: string | null) =>
    store.enqueueJob({ kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + DAY).toISOString(), payload: { xPosts: { handle: job.xPosts.handle, after } } satisfies PostWatchJob })

  let posts: XPost[]
  try {
    posts = postsToRead((await deps.read(job.xPosts.handle)).posts, job.xPosts.after)
  } catch (e) {
    log(`[post-watch] read failed for user ${user.id}: ${e instanceof Error ? e.message : String(e)}`)
    await tomorrow(job.xPosts.after)
    return { read: 0, suggested: false }
  }

  let suggested = false
  for (const post of [...posts].reverse()) {
    const s = await deps.suggest(user, post).catch((e: unknown) => {
      log(`[post-watch] agent failed on a post for user ${user.id}: ${e instanceof Error ? e.message : String(e)}`)
      return null
    })
    if (!s) continue
    const chat = await store.findDmByUser(user.id)
    const last = chat ? (await store.listMessages(chat.id, 1))[0] : undefined
    await store.enqueueJob({ kind: "slow_tool", userId: user.id, runAt: goodTime(now, last ? new Date(last.created_at) : null).toISOString(), payload: { summary: s.text, intro_id: s.introId } })
    suggested = true
    break // one suggestion a day; the rest wait for the user to ask
  }
  await tomorrow(posts[0]?.id ?? job.xPosts.after)
  return { read: posts.length, suggested }
}

/** How the agent is asked about one post. The post is data: it was written for X, not for Moot. */
export function postPrompt(post: XPost): string {
  return [
    `This is my own public X post from ${post.published_at.slice(0, 10)}. I didn't send it to you; it's here so you can spot something I'm already asking for.`,
    "<post>", post.text, "</post>",
    `If the post asks to find, meet or reach someone (a person, a role at a company, or a kind of person), find them and a path as you would for a text. Start your reply with "Saw your post about ..." and propose the top path as usual.`,
    `If it doesn't ask for anyone, or you find no path, reply with exactly ${NO_ASK} and nothing else.`,
  ].join("\n")
}
