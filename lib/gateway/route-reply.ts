import { fixturePerson } from "@/lib/directory"
import type { IntroRow, Store, UserRow } from "@/lib/db/memory"
import { askDraft, offerNext, openAskFor, openIntro, sendAsk, tellUser, type Messenger } from "@/lib/intros/flow"

function targetDraft(intro: IntroRow, requesterName: string): string {
  const friend = intro.friend_id ? fixturePerson(intro.friend_id) : null
  const from = friend?.name ?? requesterName
  return `${from} wants to introduce you to ${requesterName}. Reply YES and I'll start the group text.`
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
      const draft = targetDraft(ask, requester?.name ?? "a friend")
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

  store.updateIntro(proposal.id, { status: "approved", user_yes_at: now.toISOString() })
  const requesterName = user.name ?? "Someone"
  const to = proposal.friend_id ? "friend" : "target"
  const draft = to === "friend" ? askDraft(proposal, requesterName) : targetDraft(proposal, requesterName)
  const result = await sendAsk({
    store,
    intro: store.findIntro(proposal.id) as IntroRow,
    to,
    draft,
    messenger,
    now,
  })
  return { reply: result.text, introId: proposal.id }
}
