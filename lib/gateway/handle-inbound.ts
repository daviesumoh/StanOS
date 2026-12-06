import { runAgent } from "@/lib/agent/run"
import { parseRules, type Goal } from "@/lib/ranking/parse-request.ts"
import { isNewAsk, mergeGoal } from "@/lib/agent/goal"
import { CARD_COMMAND, cardCommand, GROUP_COMMAND, groupCommand, routeCard, routeGroupConsent } from "@/lib/cards/cards"
import { CONNECT_GOOGLE, startGoogleConnect } from "@/lib/sync/flow"
import { shortReply, parseHandles } from "@/lib/approval"
import { hashPassword } from "@/lib/auth/password"
import { EmailTakenError, PhoneInvalidError, createAccount, updateProfile } from "@/lib/auth/store"
import { continueSignup } from "@/lib/auth/signup-turn"
import { fixtureUserByPhone } from "@/lib/directory"
import type { Store, UserRow } from "@/lib/db/memory"
import { runDue } from "@/lib/jobs/runner"
import { routeRelay, routeReview, routeShortReply } from "@/lib/gateway/route-reply"
import { openAskFor } from "@/lib/intros/flow"
import { pendingRelays, relayReminder } from "@/lib/gateway/route-reply"
import type { InboundMessage } from "@/lib/linq/parse"
import { createLinqGroup, sendLinqMessage, type SentMessage } from "@/lib/linq/send"

export type HandleResult =
  | { status: "duplicate" }
  | { status: "ignored" }
  | { status: "replied"; userId: string; createdUser: boolean; reply: string }

export async function handleInbound(input: {
  store: Store
  deliveryId: string
  message: InboundMessage
  send?: (to: string, text: string) => Promise<SentMessage>
  group?: (phones: string[], text: string) => Promise<SentMessage>
  now?: Date
  /** Keep the text in the thread when a reply fails. Web send uses this. Linq retries do not. */
  keepOnError?: boolean
  /** Web replies identify the proposal being reviewed, rather than using the last text. */
  introId?: string
}): Promise<HandleResult> {
  const store = input.store
  const message = input.message
  const now = input.now ?? new Date()
  const send = input.send ?? sendLinqMessage
  const messenger = { send, group: input.group ?? createLinqGroup }
  if (message.isGroup) return { status: "ignored" }
  if (!store.claimEvent(input.deliveryId)) return { status: "duplicate" }
  if (store.findMessageByLinqId(message.messageId)) return { status: "duplicate" }

  const known = fixtureUserByPhone(message.from)
  const existing = store.findUserByPhone(message.from) ?? (known ? store.adoptUser({ phone: known.phone ?? message.from, personId: known.personId, name: known.name, userId: known.userId ?? undefined }) : null)
  const created = existing ?? store.createUser({ phone: message.from }).user
  const chat =
    store.findChatByLinqId(message.chatId) ??
    store.createChat({ linqChatId: message.chatId, kind: "dm", userId: created.id })

  store.insertMessage({
    chatId: chat.id,
    senderId: created.person_id,
    direction: "in",
    body: message.text,
    linqMessageId: message.messageId,
    attachments: (message.images ?? []).map((image) => ({
      type: "image" as const,
      url: image.url,
      id: image.id,
      mime_type: image.mimeType,
    })),
    introId: input.introId,
  })

  let acknowledged = false
  try {
    const reply = await decideReply({ store, user: created, chatId: chat.id, text: message.text, messenger, now, introId: input.introId })
    const sent = await send(message.from, reply.text)
    acknowledged = true
    store.insertMessage({
      chatId: chat.id,
      senderId: null,
      direction: "out",
      body: reply.text,
      linqMessageId: sent.messageId,
      introId: reply.introId,
    })
    try {
      await runDue(store, messenger, now)
    } catch {
      // The reply is already delivered. A job failure must not make Linq redeliver this text.
    }
    return { status: "replied", userId: created.id, createdUser: !existing, reply: reply.text }
  } catch (error) {
    if (!acknowledged && input.keepOnError) {
      const fallback = "I couldn't answer that just now. Your message is here. Send it again in a moment."
      store.insertMessage({
        chatId: chat.id,
        senderId: null,
        direction: "out",
        body: fallback,
        linqMessageId: `web-error-${input.deliveryId}`,
        introId: null,
      })
      return { status: "replied", userId: created.id, createdUser: !existing, reply: fallback }
    }
    if (!acknowledged) {
      store.deleteMessageByLinqId(message.messageId)
      store.releaseEvent(input.deliveryId)
    }
    throw error
  }
}

async function decideReply(input: {
  store: Store
  user: UserRow
  chatId: string
  text: string
  messenger: { send: (to: string, text: string) => Promise<SentMessage>; group: (phones: string[], text: string) => Promise<SentMessage> }
  now: Date
  introId?: string
}): Promise<{ text: string; introId: string | null }> {
  if (input.introId) {
    const intro = input.store.findIntro(input.introId)
    if (!intro || intro.user_id !== input.user.id) throw new Error("Introduction not found")
    const reviewed = await routeReview({ ...input, introId: intro.id })
    if (reviewed) return { text: reviewed.reply, introId: reviewed.introId }
    const previewOnly = /^preview[.!]?$/i.test(input.text.trim())
    const answer = previewOnly ? "yes" : shortReply(input.text)
    if (answer) {
      const routed = await routeShortReply({ ...input, answer, introId: intro.id, previewOnly })
      if (routed) return { text: routed.reply, introId: routed.introId }
    }
    return { text: "Open your StanOS thread to start a new request.", introId: intro.id }
  }
  // StanOS cards (lib/cards): "my card" / "card for @x", and onboarding someone who scanned one.
  if (CARD_COMMAND.test(input.text)) return { text: cardCommand(input.store, input.user, input.text), introId: null }
  if (GROUP_COMMAND.test(input.text)) return { text: await groupCommand(input.store, input.user, input.text, input.messenger), introId: null }
  // A YES or NO to "OK to share your number for Luke's group?", unless an intro ask is open.
  if (!openAskFor(input.store, input.user.person_id)) {
    const consent = await routeGroupConsent({ store: input.store, user: input.user, text: input.text, messenger: input.messenger })
    if (consent) return consent
  }
  const carded = await routeCard({ store: input.store, user: input.user, text: input.text, messenger: input.messenger, now: input.now })
  if (carded) return carded

  // Explicit TELL / DON'T TELL first: they're never draft feedback or a yes to something else.
  const relayed = await routeRelay({ store: input.store, user: input.user, text: input.text, messenger: input.messenger })
  if (relayed) return { text: relayed.reply, introId: relayed.introId }

  const reviewed = await routeReview({ store: input.store, user: input.user, text: input.text, messenger: input.messenger, now: input.now })
  if (reviewed) return { text: reviewed.reply, introId: reviewed.introId }

  const previewOnly = /^preview[.!]?$/i.test(input.text.trim())
  const answer = previewOnly ? "yes" : shortReply(input.text)
  if (answer) {
    const routed = await routeShortReply({
      store: input.store,
      user: input.user,
      text: input.text,
      answer,
      messenger: input.messenger,
      now: input.now,
      previewOnly,
    })
    if (routed) return { text: routed.reply, introId: routed.introId }
  }

  const handles = input.store.listHandles(input.user.person_id)
  // X already knows who this is. The first DM asks for handles, the same as before account signup.
  if (input.user.phone.startsWith("x:")) {
    const ready = handles.some((handle) => handle.platform === "instagram") && handles.some((handle) => handle.platform === "x")
    if (!ready) {
      if (openAskFor(input.store, input.user.person_id)) return { text: "Just reply YES or NO.", introId: null }
      const relay = pendingRelays(input.store, input.user.person_id)[0]
      const parsed = parseHandles(input.text)
      if (relay && !parsed) return { text: relayReminder(input.store, relay), introId: null }
      if (!parsed) return { text: "Text me your Instagram and X handles, like @name and @name.", introId: null }
      input.store.setHandles(input.user.person_id, [
        { platform: "instagram", handle: parsed.instagram },
        { platform: "x", handle: parsed.x },
      ])
      input.store.enqueueJob({
        kind: "scrape",
        userId: input.user.id,
        runAt: input.now.toISOString(),
        payload: parsed,
      })
      return { text: "On it.", introId: null }
    }
  }

  const signup = continueSignup(
    {
      name: input.user.name,
      email: input.user.email ?? null,
      hasPassword: Boolean(input.user.password_hash),
      socialsSkipped: input.user.socials_skipped,
      handles: handles.flatMap((handle) =>
        handle.platform === "instagram" || handle.platform === "x" || handle.platform === "linkedin" || handle.platform === "tiktok"
          ? [{ platform: handle.platform, handle: handle.handle }]
          : [],
      ),
    },
    input.text,
  )
  if (!signup.done) {
    // Someone answering an ask, or deciding on a relay, is never sent into sign-up.
    if (openAskFor(input.store, input.user.person_id)) return { text: "Just reply YES or NO.", introId: null }
    const relay = pendingRelays(input.store, input.user.person_id)[0]
    const advancing = Boolean(signup.name || signup.email || signup.password || signup.handles?.length || signup.socialsSkipped)
    if (relay && !advancing) return { text: relayReminder(input.store, relay), introId: null }
    if (signup.name || signup.email || signup.password || signup.socialsSkipped) {
      input.store.updateUser(input.user.id, {
        name: signup.name,
        email: signup.email,
        password: signup.password ? await hashPassword(signup.password) : undefined,
        socialsSkipped: signup.socialsSkipped,
      })
    }
    if (signup.password && input.user.name && input.user.email) {
      try {
        const account = await createAccount({ name: input.user.name, email: input.user.email, password: signup.password, phone: input.user.phone })
        await updateProfile(account.id, { phone: input.user.phone })
      } catch (error) {
        // An iMessage email is a real handle and not a phone. The text account still keeps the password.
        if (!(error instanceof EmailTakenError) && !(error instanceof PhoneInvalidError)) throw error
      }
    }
    if (signup.handles?.length) {
      input.store.setHandles(input.user.person_id, signup.handles)
      const instagram = signup.handles.find((handle) => handle.platform === "instagram")?.handle
      const x = signup.handles.find((handle) => handle.platform === "x")?.handle
      if (instagram && x) {
        input.store.enqueueJob({
          kind: "scrape",
          userId: input.user.id,
          runAt: input.now.toISOString(),
          payload: { instagram, x },
        })
      }
    }
    return { text: signup.reply, introId: null }
  }

  // "connect google": Gmail, Calendar and Contacts sync through Composio (lib/sync).
  if (CONNECT_GOOGLE.test(input.text)) return { text: await startGoogleConnect(input.store, input.user, input.now), introId: null }

  if (input.text.trim()) {
    // A new ask closes the open request; a follow-up ("make it 50k+") refines it.
    const parsed = parseRules(input.text)
    const open = input.store.listOpenRequests(input.user.id)[0]
    if (open && !isNewAsk(parsed)) {
      input.store.updateRequest(open.id, { text: `${open.text}\n${input.text}`, goal: mergeGoal(open.goal as Partial<Goal> | null, parsed) })
    } else {
      if (open) input.store.updateRequest(open.id, { status: "done" })
      input.store.insertRequest({ userId: input.user.id, text: input.text, goal: parsed })
    }
  }
  const turned = await runAgent({ store: input.store, userId: input.user.id, chatId: input.chatId, now: input.now })
  return { text: turned.reply, introId: turned.introId }
}
