import type { Messenger } from "@/lib/intros/flow"
import { isIcsJob, runIcsJob } from "@/lib/account/ics-connect"
import { isOutlookJob, runOutlookJob } from "@/lib/sync/outlook"
import { isResearchJob, queueResearch, researchNetwork, researchSummary } from "@/lib/enrich/research"
import { getStore, type LiveStore } from "@/lib/db/memory"
import { isEventbriteJob, runEventbriteJob } from "@/lib/sync/eventbrite"
import { askDraft, expireDue, retryQueuedRelays, sendAsk, tellUser } from "@/lib/intros/flow"
import { targetAskText } from "@/lib/intros/wording"
import { fixturePerson } from "@/lib/directory"
import type { UserRow } from "@/lib/db/memory"
import { apifyOn, scrapeUserNetwork } from "@/lib/tools/scrape"
import { isGoogleJob, runGoogleJob } from "@/lib/sync/flow"
import { agentSuggester, isPostWatchJob, queuePostWatch, runPostWatch, socialcrawlPostReader } from "@/lib/onboarding/post-watch"

import { isXNetworkJob, runXNetworkJob } from "@/lib/sync/x-network"
import { xOn } from "@/lib/x/enabled"

let running: Promise<void> | null = null

export function runDue(store: LiveStore, messenger: Messenger, now = new Date()): Promise<void> {
  if (running) return running
  running = runDueOnce(store, messenger, now).finally(() => {
    running = null
  })
  return running
}

async function runDueOnce(store: LiveStore, messenger: Messenger, now: Date): Promise<void> {
  await expireDue(store, now, messenger)
  await retryQueuedRelays(store, messenger)
  for (const intro of await store.listIntros()) {
    // One failing intro (a send error, a bad row) mustn't block the rest of the queue or the jobs.
    try {
      const user = await store.findUserById(intro.user_id)
      if (!user) continue
      // An approved intro whose target already said yes (a first-degree card) is being opened, not asked.
      if (intro.status === "approved" && intro.target_answer === "yes") continue
      // A card intro arrives approved with the friend's YES already given (they made the card): ask the target.
      const to = intro.status === "waiting_target" ? "target" : intro.status === "approved" && intro.user_yes_at ? (intro.friend_id && intro.friend_answer !== "yes" ? "friend" : "target") : null
      if (!to) continue
      const result = await sendAsk({
        store,
        intro,
        to,
        draft: intro.draft ?? (to === "friend" ? await askDraft(store, intro, user.name ?? "Someone") : await targetAskText(store, intro, user.name ?? "Someone")),
        messenger,
        now,
      })
      // The requester hears about their own leg: the friend ask, or a direct ask to the target.
      if (!result.waiting && (to === "friend" || !intro.friend_id)) await messenger.send(user.phone, result.text)
      // A delayed ask to the target is the friend's business: tell the friend, not the requester.
      if (!result.waiting && to === "target" && intro.friend_id) {
        const friend = fixturePerson(intro.friend_id)
        if (friend?.phone) await messenger.send(friend.phone, result.text)
      }
    } catch (error) {
      console.error(`job runner: intro ${intro.id} failed`, error)
    }
  }
  for (;;) {
    const [job] = await store.listDueJobs(now.toISOString())
    if (!job) break
    const user = await store.findUserById(job.user_id)
    if (!user) {
      await store.completeJob(job.id, now.toISOString())
      continue
    }
    if (job.kind === "scrape" && isXNetworkJob(job.payload)) {
      if (xOn()) await runXNetworkJob(store, user, job.payload, now) // off: drop the job, no X API calls
      await store.completeJob(job.id, now.toISOString())
      continue
    }
    // Google sync (lib/sync/flow.ts) texts its own results and schedules its next run.
    if (job.kind === "scrape" && isIcsJob(job.payload)) {
      await store.completeJob(job.id, now.toISOString())
      await runIcsJob(store, user.id, job.payload, now).catch(() => undefined)
      continue
    }
    if (job.kind === "scrape" && isOutlookJob(job.payload)) {
      await store.completeJob(job.id, now.toISOString())
      await runOutlookJob(store, user, job.payload, now, messenger).catch(() => undefined)
      continue
    }
    if (job.kind === "scrape" && isResearchJob(job.payload)) {
      await store.completeJob(job.id, now.toISOString())
      const r = await researchNetwork(user.id, { limit: job.payload.research.limit, now }).catch(() => null)
      const text = r ? researchSummary(r) : null
      if (text && job.payload.research.tell !== false) await messenger.send(user.phone, text).catch(() => undefined)
      continue
    }
    if (job.kind === "scrape" && isEventbriteJob(job.payload)) {
      await store.completeJob(job.id, now.toISOString())
      await runEventbriteJob(store, user, job.payload, now, messenger).catch(() => undefined)
      continue
    }
    // Reads the user's own new X posts and queues a suggestion for one that asks for someone.
    if (job.kind === "scrape" && isPostWatchJob(job.payload)) {
      await store.completeJob(job.id, now.toISOString())
      const read = socialcrawlPostReader()
      if (read) await runPostWatch(store, user, job.payload, now, { read, suggest: agentSuggester(store) }).catch((e: unknown) => console.warn(`[post-watch] ${String(e).slice(0, 200)}`))
      continue
    }
    if (job.kind === "scrape" && isGoogleJob(job.payload)) {
      await store.completeJob(job.id, now.toISOString())
      await runGoogleJob(store, user, job.payload, now, messenger).catch(() => undefined)
      continue
    }
    const payload = job.payload as { instagram?: string; x?: string; summary?: string; body?: string; intro_id?: string | null }
    const text = job.kind === "scrape"
      ? await signUpScrape(user, payload)
      : job.kind === "slow_tool"
        ? (payload.summary ?? "Done.")
        : (payload.body ?? "Reminder.")
    // A slow tool that proposed an intro (load_event) is logged with it, so a YES answers it.
    if (job.kind === "slow_tool" && payload.intro_id) await tellUser(store, user.id, text, payload.intro_id, messenger)
    else await messenger.send(user.phone, text)
    await store.completeJob(job.id, now.toISOString())
  }
}

export function ensureJobLoop(store: LiveStore, messenger: Messenger): void {
  // On Vercel the cron route runs due jobs. A timer inside one function dies with that instance.
  if (process.env.VERCEL) return
  const globalLoop = globalThis as unknown as { __stanosJobLoop?: boolean }
  if (globalLoop.__stanosJobLoop) return
  globalLoop.__stanosJobLoop = true
  const timer = setInterval(() => {
    void runDue(store, messenger).catch(() => undefined)
  }, 60_000)
  timer.unref()
}

/** Sign-up: with Apify, who the user follows becomes their network before they ask for anyone. */
async function signUpScrape(user: UserRow, handles: { instagram?: string; x?: string }): Promise<string> {
  const ready = "Text me who you want to meet: a person, a niche, or an event link."
  // Their own posts may already ask for someone; read them whether or not Apify is on.
  if (handles.x) await queuePostWatch(getStore(), user.id, handles.x, new Date()).catch((e: unknown) => console.warn(`[post-watch] not queued: ${String(e).slice(0, 200)}`))
  if (!apifyOn()) return `You're set up. ${ready}`
  try {
    const r = await scrapeUserNetwork(user, handles)
    queueResearchLater(user.id)
    return `You're set up. I can see ${r.following} accounts you follow${r.mutuals ? `, ${r.mutuals} of them mutuals on X` : ""}. ${ready}`
  } catch {
    return `You're set up, though I couldn't read who you follow just now. ${ready}`
  }
}

/** After sign-up's network read: research the strongest ties (lib/enrich/research.ts). */
function queueResearchLater(userId: string): void {
  // Fire and forget, but a failed insert (Postgres) is caught here rather than left unhandled.
  void queueResearch(getStore(), userId, new Date()).catch(() => undefined) /* research is a bonus */
}
