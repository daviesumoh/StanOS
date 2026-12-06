import { fixturePerson } from "@/lib/directory"
import { handOff } from "@/lib/intros/via"
import type { IntroRow, LiveStore, UserRow } from "@/lib/db/memory"
import { targetAskText } from "@/lib/intros/wording"
import { isCancel, isSend, reviseDraft, type Reviser } from "@/lib/intros/revise"
import { isNewAsk } from "@/lib/agent/goal"
import { shortReply } from "@/lib/approval"
import { parseRules } from "@/lib/ranking/parse-request.ts"
import { askDraft, offerNext, openAskFor, openIntro, relayToFriend, sendAsk, tellRequester, tellUser, type Messenger } from "@/lib/intros/flow"

async function targetDraft(store: LiveStore, intro: IntroRow, requesterName: string): Promise<string> {
  return await targetAskText(store, intro, requesterName)
}

export async function routeShortReply(input: {
  store: LiveStore
  user: UserRow
  text: string
  answer: "yes" | "no"
  messenger: Messenger
  now: Date
  introId?: string
  previewOnly?: boolean
}): Promise<{ reply: string; introId: string | null } | null> {
  const { store, user, answer, messenger, now } = input
  const ask = input.introId || input.previewOnly ? null : await openAskFor(store, user.person_id)
  if (ask && ask.friend_id === user.person_id && ask.status === "asking_friend") {
    if (answer === "no") {
      await store.updateIntro(ask.id, { friend_answer: "no", status: "declined" })
      const next = await offerNext(store, ask.request_id, ask.user_id)
      await tellUser(store, ask.user_id, next?.text ?? "They said no, and I don't have another path.", next?.introId ?? null, messenger)
      return { reply: "Got it. I won't ask again.", introId: null }
    }
    // Two hops: this friend vouched; now ask the person who knows the target (lib/intros/via.ts).
    const via = await handOff(store, ask)
    if (via) {
      const moved = await store.findIntro(ask.id) as IntroRow
      const requester = await store.findUserById(ask.user_id)
      const viaName = fixturePerson(via)?.name?.split(/\s+/)[0] ?? "them"
      const sent = await sendAsk({ store, intro: moved, to: "friend", draft: await askDraft(store, moved, requester?.name ?? "a friend"), messenger, now })
      if (requester) await tellUser(store, requester.id, sent.waiting ? `${user.name ?? "Your friend"} is in. I'll pass it on as soon as I can.` : `${user.name ?? "Your friend"} is in. I'm asking the person they know now.`, null, messenger)
      return { reply: sent.waiting ? `Thanks! ${viaName} has another ask open, so I'll ask when it clears.` : `Thanks! I'll ask ${viaName} and say you suggested it.`, introId: null }
    }
    await store.updateIntro(ask.id, { friend_answer: "yes" })
    const target = fixturePerson(ask.target_id)
    const requester = await store.findUserById(ask.user_id)
    if (target?.isUser) {
      const draft = await targetDraft(store, ask, requester?.name ?? "a friend")
      const result = await sendAsk({
        store,
        intro: await store.findIntro(ask.id) as IntroRow,
        to: "target",
        draft,
        messenger,
        now,
      })
      if (result.waiting) {
        await store.updateIntro(ask.id, { status: "waiting_target", friend_answer: "yes", draft, waiting_since: now.toISOString() })
      }
      // One hop: the requester hears that the friend said yes, nothing about the target's side.
      if (requester) await tellUser(store, requester.id, `${user.name ?? "Your friend"}'s on it. I'll let you know if it comes together.`, null, messenger)
      return { reply: result.waiting ? `Thanks. ${target.name ?? "They"} has another ask open, so I'll send yours when it clears.` : `Thanks. I'll ask ${target.name ?? "them"}.`, introId: null }
    }
    const opened = await openIntro({ store, intro: await store.findIntro(ask.id) as IntroRow, messenger })
    if (requester) await messenger.send(requester.phone, opened)
    return { reply: /is emailing/.test(opened) ? "Thanks! Send that email when you're ready, and they'll take it from there." : /is reaching out to/.test(opened) ? "Thanks! Send that note when you're ready, and they'll take it from there." : "Thanks. I'll pass the intro along.", introId: null }
  }

  if (ask && ask.target_id === user.person_id && ask.status === "asking_target") {
    const requester = await store.findUserById(ask.user_id)
    if (answer === "no") {
      await store.updateIntro(ask.id, { target_answer: "no", status: "declined" })
      // Through a friend, the friend decides whether the requester hears about this.
      if (ask.friend_id) {
        await relayToFriend(store, await store.findIntro(ask.id) as IntroRow, "declined", messenger)
        return { reply: "No problem. I won't pass on your answer.", introId: null }
      }
      const next = await offerNext(store, ask.request_id, ask.user_id)
      await tellUser(store, ask.user_id, next?.text ?? "They passed, and I don't have another path.", next?.introId ?? null, messenger)
      return { reply: "No problem.", introId: null }
    }
    await store.updateIntro(ask.id, { target_answer: "yes" })
    const opened = await openIntro({ store, intro: await store.findIntro(ask.id) as IntroRow, messenger })
    return { reply: opened, introId: null }
  }

  const chat = await store.findDmByUser(user.id)
  const proposalId = input.introId ?? (chat
    ? [...(await store.listMessages(chat.id, 20))].reverse().find((message) => message.direction === "out" && message.intro_id)?.intro_id
    : null)
  const proposal = proposalId ? await store.findIntro(proposalId) : null
  if (!proposal || proposal.status !== "proposed" || proposal.user_id !== user.id) return null

  if (answer === "no") {
    await store.updateIntro(proposal.id, { status: "skipped" })
    const next = await offerNext(store, proposal.request_id, user.id)
    return { reply: next?.text ?? "Okay. I won't ask them.", introId: next?.introId ?? null }
  }

  // A YES authorizes the introduction request. Review is an explicit, optional action.
  const requesterName = user.name ?? "Someone"
  const to = proposal.friend_id ? "friend" : "target"
  const draft = proposal.draft || (to === "friend" ? await askDraft(store, proposal, requesterName) : await targetDraft(store, proposal, requesterName))
  if (input.previewOnly) {
    await store.updateIntro(proposal.id, { status: "reviewing", draft })
    return { reply: await reviewPrompt(store, proposal, draft), introId: proposal.id }
  }
  await store.updateIntro(proposal.id, { status: "approved", draft, user_yes_at: now.toISOString() })
  const result = await sendAsk({ store, intro: await store.findIntro(proposal.id) as IntroRow, to, draft, messenger, now })
  return { reply: result.text, introId: proposal.id }
}

async function recipientName(store: LiveStore, intro: IntroRow): Promise<string> {
  const id = intro.friend_id ?? intro.target_id
  return (await store.snapshot()).people.find((person) => person.id === id)?.name ?? fixturePerson(id)?.name ?? "them"
}

async function reviewPrompt(store: LiveStore, intro: IntroRow, draft: string): Promise<string> {
  return `Here's what I'll send ${await recipientName(store, intro)}:\n\n"${draft}"\n\nReply SEND to send it, tell me what to change, or CANCEL.`
}

/**
 * The user's reply while an ask is in review (any text, not only YES/NO): SEND sends it,
 * cancel skips the path, anything else is feedback that revises the draft.
 * Returns null when the user has no ask in review.
 */
export async function routeReview(input: {
  store: LiveStore
  user: UserRow
  text: string
  messenger: Messenger
  now: Date
  reviser?: Reviser
  introId?: string
}): Promise<{ reply: string; introId: string | null } | null> {
  const { store, user, text, messenger, now } = input
  // The draft in review is found by its state, not by whichever proposal was texted last.
  const intro = input.introId ? await store.findIntro(input.introId) : await reviewingIntro(store, user)
  if (intro && (intro.user_id !== user.id || intro.status !== "reviewing")) return null
  if (!intro || !intro.draft) return null

  // This person may also have been asked for an intro. A bare yes/no answers that ask;
  // only an explicit SEND sends their own draft.
  const askedOf = await openAskFor(store, user.person_id)
  if (!input.introId && askedOf && !/^\s*send\b/i.test(text) && shortReply(text)) return null

  // A new request ends the review; the gateway handles it as a new ask.
  if (isNewAsk(parseRules(text)) && !looksLikeFeedback(text)) {
    await store.updateIntro(intro.id, { status: "skipped" })
    return null
  }

  if (isSend(text) || /^\s*send\b/i.test(text)) {
    await store.updateIntro(intro.id, { status: "approved", user_yes_at: now.toISOString() })
    const result = await sendAsk({
      store,
      intro: await store.findIntro(intro.id) as IntroRow,
      to: intro.friend_id ? "friend" : "target",
      draft: intro.draft,
      messenger,
      now,
    })
    return { reply: result.text, introId: intro.id }
  }

  if (isCancel(text)) {
    await store.updateIntro(intro.id, { status: "skipped" })
    const next = await offerNext(store, intro.request_id, user.id)
    return { reply: next ? `Okay, I won't send it. ${next.text}` : "Okay, I won't send it.", introId: next?.introId ?? null }
  }

  const revised = await reviseDraft(
    { draft: intro.draft, feedback: text, requester: user.name ?? "Your friend", recipient: await recipientName(store, intro) },
    input.reviser,
  )
  if (!revised) {
    return {
      reply: `I couldn't work out that change. Send me the exact message in quotes, tell me what to add or cut, reply SEND to send it as is, or CANCEL to drop it.`,
      introId: intro.id,
    }
  }
  // The revision may have taken a while (an LLM): only save it if nothing moved meanwhile.
  const current = await store.findIntro(intro.id)
  if (!current || current.status !== "reviewing" || current.draft !== intro.draft) {
    return { reply: "That message already went out, so I didn't change it.", introId: intro.id }
  }
  await store.updateIntro(intro.id, { draft: revised })
  return { reply: await reviewPrompt(store, intro, revised), introId: intro.id }
}

/** Intros waiting on this friend's choice about telling the requester. */
export async function pendingRelays(store: LiveStore, friendPersonId: string): Promise<IntroRow[]> {
  return (await store.listIntros()).filter((i) => i.friend_id === friendPersonId && i.relay === "pending")
}

async function requesterFirstName(store: LiveStore, intro: IntroRow): Promise<string> {
  return ((await store.findUserById(intro.user_id))?.name ?? "them").split(" ")[0]
}

export async function relayReminder(store: LiveStore, intro: IntroRow): Promise<string> {
  const a = await requesterFirstName(store, intro)
  return `Reply TELL to let ${a} know the intro won't happen, or DON'T TELL and I won't say anything.`
}

// Explicit forms only, aimed at the requester: never "let me know" or "tell me".
const TELL = /^(?:(?:yes|ok|okay),?\s+|you can\s+|please\s+)?(?:tell(?:\s+(?!me\b|us\b)([a-z][\w'-]*))?|let\s+(?!me\b|us\b)([a-z][\w'-]*)\s+know)[.!]?$/i
const KEEP = /^(?:don'?t|do not|no,? don'?t)\s+tell\b|^keep it quiet|^say nothing/i

/**
 * The friend's choice after the target declined or went quiet. Returns null unless this person
 * has a relay pending, or when their reply is meant for something else.
 */
export async function routeRelay(input: {
  store: LiveStore
  user: UserRow
  text: string
  messenger: Messenger
}): Promise<{ reply: string; introId: string | null } | null> {
  const { store, user, messenger } = input
  const pending = await pendingRelays(store, user.person_id)
  if (!pending.length) return null
  const text = input.text.trim()
  const tell = text.match(TELL)
  const who = (tell?.[1] ?? tell?.[2])?.toLowerCase()
  const isTell = Boolean(tell)
  // Only explicit forms count: a bare yes/no may be an answer to something else entirely
  // (an ask, their own proposal), and the relay prompt never offers YES/NO.
  if (KEEP.test(text)) {
    for (const intro of pending) await store.updateIntro(intro.id, { relay: "kept" })
    return { reply: "Okay, I won't say anything.", introId: null }
  }
  if (!isTell) return null

  // Which intro? A named requester picks it; otherwise there must be exactly one.
  const named = who && !["him", "her", "them"].includes(who)
    ? await Promise.all(pending.map(async (intro) => ((await requesterFirstName(store, intro)).toLowerCase() === who ? intro : null)))
    : pending
  const byName = named.filter((intro): intro is IntroRow => intro != null)
  if (byName.length === 1) return { reply: await tellRequester(store, byName[0], messenger), introId: null }
  const names = [...new Set(await Promise.all(pending.map((intro) => requesterFirstName(store, intro))))]
  return { reply: `Who should I tell? Reply ${names.map((n) => `TELL ${n.toUpperCase()}`).join(" or ")}.`, introId: null }
}

/** The user's intro in review: the one their most recent review prompt was about. */
async function reviewingIntro(store: LiveStore, user: UserRow): Promise<IntroRow | null> {
  const reviewing = (await store.listIntros()).filter((i) => i.user_id === user.id && i.status === "reviewing")
  if (!reviewing.length) return null
  if (reviewing.length === 1) return reviewing[0]
  const chat = await store.findDmByUser(user.id)
  const ids = new Set(reviewing.map((i) => i.id))
  const latest = chat ? [...(await store.listMessages(chat.id, 50))].reverse().find((m) => m.direction === "out" && m.intro_id && ids.has(m.intro_id)) : null
  return reviewing.find((i) => i.id === latest?.intro_id) ?? reviewing[reviewing.length - 1]
}

/** Edit instructions that happen to name a person or niche are still feedback. */
function looksLikeFeedback(text: string): boolean {
  const t = text.trim().replace(/^(can|could|would) you\s+|^(please|pls|plz)\s+|^also\s+/i, "")
  return /^(mention|add|include|say|tell|don'?t|do not|remove|take out|drop|without|make it|shorter|change|put|note|let (him|her|them) know)\b|^["“]|\b(his|her|their) handle is\b/i.test(t)
}
