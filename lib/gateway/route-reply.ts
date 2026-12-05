import { fixturePerson } from "@/lib/directory"
import type { IntroRow, Store, UserRow } from "@/lib/db/memory"
import { targetAskText } from "@/lib/intros/wording"
import { isCancel, isSend, reviseDraft, type Reviser } from "@/lib/intros/revise"
import { askDraft, offerNext, openAskFor, openIntro, sendAsk, tellUser, type Messenger } from "@/lib/intros/flow"

function targetDraft(store: Store, intro: IntroRow, requesterName: string): string {
  return targetAskText(store, intro, requesterName)
}

export async function routeShortReply(input: {
  store: Store
  user: UserRow
  text: string
  answer: "yes" | "no"
  messenger: Messenger
  now: Date
}): Promise<{ reply: string; introId: string | null } | null> {
  const { store, user, answer, messenger, now } = input
  const ask = openAskFor(store, user.person_id)
  if (ask && ask.friend_id === user.person_id && ask.status === "asking_friend") {
    if (answer === "no") {
      store.updateIntro(ask.id, { friend_answer: "no", status: "declined" })
      const next = offerNext(store, ask.request_id, ask.user_id)
      await tellUser(store, ask.user_id, next?.text ?? "They said no, and I don't have another path.", next?.introId ?? null, messenger)
      return { reply: "Got it. I won't ask again.", introId: null }
    }
    store.updateIntro(ask.id, { friend_answer: "yes" })
    const target = fixturePerson(ask.target_id)
    const requester = store.findUserById(ask.user_id)
    if (target?.isUser) {
      const draft = targetDraft(store, ask, requester?.name ?? "a friend")
      const result = await sendAsk({
        store,
        intro: store.findIntro(ask.id) as IntroRow,
        to: "target",
        draft,
        messenger,
        now,
      })
      if (result.waiting) {
        store.updateIntro(ask.id, { status: "waiting_target", friend_answer: "yes", draft })
      }
      if (requester) await messenger.send(requester.phone, result.text)
      return { reply: result.waiting ? result.text : "Thanks. I'll ask them.", introId: null }
    }
    const opened = await openIntro({ store, intro: store.findIntro(ask.id) as IntroRow, messenger })
    if (requester) await messenger.send(requester.phone, opened)
    return { reply: "Thanks. I'll pass the intro along.", introId: null }
  }

  if (ask && ask.target_id === user.person_id && ask.status === "asking_target") {
    const requester = store.findUserById(ask.user_id)
    if (answer === "no") {
      store.updateIntro(ask.id, { target_answer: "no", status: "declined" })
      const next = offerNext(store, ask.request_id, ask.user_id)
      await tellUser(store, ask.user_id, next?.text ?? "They said no, and I don't have another path.", next?.introId ?? null, messenger)
      return { reply: "No problem.", introId: null }
    }
    store.updateIntro(ask.id, { target_answer: "yes" })
    const opened = await openIntro({ store, intro: store.findIntro(ask.id) as IntroRow, messenger })
    return { reply: opened, introId: null }
  }

  const chat = store.findDmByUser(user.id)
  const proposalId = chat
    ? [...store.listMessages(chat.id, 20)].reverse().find((message) => message.direction === "out" && message.intro_id)?.intro_id
    : null
  const proposal = proposalId ? store.findIntro(proposalId) : null
  if (!proposal || proposal.status !== "proposed" || proposal.user_id !== user.id) return null

  if (answer === "no") {
    store.updateIntro(proposal.id, { status: "skipped" })
    const next = offerNext(store, proposal.request_id, user.id)
    return { reply: next?.text ?? "Okay. I won't ask them.", introId: next?.introId ?? null }
  }

  // YES to the path: show the exact ask first. Nothing is sent until the user replies SEND.
  const requesterName = user.name ?? "Someone"
  const to = proposal.friend_id ? "friend" : "target"
  const draft = to === "friend" ? askDraft(store, proposal, requesterName) : targetDraft(store, proposal, requesterName)
  store.updateIntro(proposal.id, { status: "reviewing", draft })
  return { reply: reviewPrompt(proposal, draft), introId: proposal.id }
}

function recipientName(intro: IntroRow): string {
  const id = intro.friend_id ?? intro.target_id
  return fixturePerson(id)?.name ?? "them"
}

function reviewPrompt(intro: IntroRow, draft: string): string {
  return `Here's what I'll send ${recipientName(intro)}:\n\n"${draft}"\n\nReply SEND to send it, or tell me what to change.`
}

/**
 * The user's reply while an ask is in review (any text, not only YES/NO): SEND sends it,
 * cancel skips the path, anything else is feedback that revises the draft.
 * Returns null when the user has no ask in review.
 */
export async function routeReview(input: {
  store: Store
  user: UserRow
  text: string
  messenger: Messenger
  now: Date
  reviser?: Reviser
}): Promise<{ reply: string; introId: string | null } | null> {
  const { store, user, text, messenger, now } = input
  const chat = store.findDmByUser(user.id)
  const lastId = chat
    ? [...store.listMessages(chat.id, 20)].reverse().find((message) => message.direction === "out" && message.intro_id)?.intro_id
    : null
  const intro = lastId ? store.findIntro(lastId) : null
  if (!intro || intro.status !== "reviewing" || intro.user_id !== user.id || !intro.draft) return null

  if (isSend(text)) {
    store.updateIntro(intro.id, { status: "approved", user_yes_at: now.toISOString() })
    const result = await sendAsk({
      store,
      intro: store.findIntro(intro.id) as IntroRow,
      to: intro.friend_id ? "friend" : "target",
      draft: intro.draft,
      messenger,
      now,
    })
    return { reply: result.text, introId: intro.id }
  }

  if (isCancel(text)) {
    store.updateIntro(intro.id, { status: "skipped" })
    const next = offerNext(store, intro.request_id, user.id)
    return { reply: next ? `Okay, I won't send it. ${next.text}` : "Okay, I won't send it.", introId: next?.introId ?? null }
  }

  const revised = await reviseDraft(
    { draft: intro.draft, feedback: text, requester: user.name ?? "Your friend", recipient: recipientName(intro) },
    input.reviser,
  )
  if (!revised) {
    return {
      reply: `I couldn't work out that change. Send me the exact message in quotes, tell me what to add or cut, or reply SEND to send it as is.`,
      introId: intro.id,
    }
  }
  store.updateIntro(intro.id, { draft: revised })
  return { reply: reviewPrompt(intro, revised), introId: intro.id }
}
