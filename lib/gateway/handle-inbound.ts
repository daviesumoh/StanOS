import { runAgent } from "@/lib/agent/run"
import { parseRules, type Goal } from "@/lib/ranking/parse-request.ts"
import { isNewAsk, mergeGoal } from "@/lib/agent/goal"
import { SPOT_COMMAND, routeSpot, spotCommand } from "@/lib/intros/spot"
import { CARD_COMMAND, cardCommand, GROUP_COMMAND, groupCommand, routeCard, routeGroupConsent, setHasSocials, tellOwnerSignedUp } from "@/lib/cards/cards"
import { CONNECT_GOOGLE, startGoogleConnect } from "@/lib/sync/flow"
import { CONNECT_EVENTBRITE, startEventbriteConnect } from "@/lib/sync/eventbrite"
import { CONNECT_OUTLOOK, startOutlookConnect } from "@/lib/sync/outlook"
import { resetCommand, testingFresh } from "@/lib/onboarding/reset"
import { feedbackText } from "@/lib/feedback"
import { CONNECT_STAN, MY_STAN, SEND_LINK, connectStan, myStan, sendStanLink } from "@/lib/stan/links"
import { RESEARCH_COMMAND, queueResearch } from "@/lib/enrich/research"
import { OPEN_COMMAND, setOpenness } from "@/lib/policy/reach"
import { CONTACTS_ASK, CONTACTS_HOW, importContactFiles } from "@/lib/onboarding/contacts"
import { SYNC_X, syncX } from "@/lib/onboarding/sync-x"
import { DISCONNECT, WEB_LOGIN, WEB_LOGIN_CANCEL, WHAT_DO_YOU_KNOW, awaitingPassword, disconnect, noPathNudge, offerConnections, routeOptin, routeWebLogin, startWebLogin, textPhone, whatDoYouKnow } from "@/lib/onboarding/optin"
import { ABOUT_COMMAND, SHARE_COMMAND, aboutCommand, shareCommand } from "@/lib/account/about-me"
import { shortReply } from "@/lib/approval"
import { hashPassword } from "@/lib/auth/password"
import { EmailTakenError, PhoneInvalidError, createAccount, updateProfile } from "@/lib/auth/store"
import { appAnswer, continueSignup, parseSocials, savedHandles } from "@/lib/auth/signup-turn"
import { cacheGet, cacheSet } from "@/lib/cache"
import { fixtureUserByPhone } from "@/lib/directory"
import type { LiveStore, Store, UserRow } from "@/lib/db/memory"
import { runDue } from "@/lib/jobs/runner"
import { routePick, routeRelay, routeReview, routeShortReply } from "@/lib/gateway/route-reply"
import { openAskFor } from "@/lib/intros/flow"
import { pendingRelays, relayReminder } from "@/lib/gateway/route-reply"
import type { InboundMessage } from "@/lib/linq/parse"
import { createLinqGroup, sendContactCard, sendLinqMessage, type SentMessage } from "@/lib/linq/send"

export type HandleResult =
  | { status: "duplicate" }
  | { status: "ignored" }
  | { status: "replied"; userId: string; createdUser: boolean; reply: string }

export async function handleInbound(input: {
  store: LiveStore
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
  setHasSocials(async (u) => (await store.listHandles(u.person_id)).some((h) => ["instagram", "x", "linkedin", "tiktok"].includes(h.platform)))
  if (message.isGroup) return { status: "ignored" }
  if (!await store.claimEvent(input.deliveryId)) return { status: "duplicate" }
  if (await store.findMessageByLinqId(message.messageId)) return { status: "duplicate" }

  // A team phone testing onboarding ("/reset") is a stranger until "/team".
  const known = testingFresh(message.from) ? null : fixtureUserByPhone(message.from)
  const found = await store.findUserByPhone(message.from)
  // A known person (the demo team) always gets their own identity, even if an earlier text made a
  // stranger record for this phone: otherwise they'd be onboarded onto their own card.
  const stale = Boolean(found && known && found.person_id !== known.personId)
  const existing = found && !stale ? found : (known ? await store.adoptUser({ phone: known.phone ?? message.from, personId: known.personId, name: known.name, userId: known.userId ?? undefined, replace: stale }) : found)
  const created = existing ?? (await store.createUser({ phone: message.from })).user
  const chat =
    await store.findChatByLinqId(message.chatId) ??
    await store.createChat({ linqChatId: message.chatId, kind: "dm", userId: created.id })

  await store.insertMessage({
    chatId: chat.id,
    senderId: created.person_id,
    direction: "in",
    // A reply to "web login"'s password ask is never kept in the thread.
    body: awaitingPassword(created) && !WEB_LOGIN_CANCEL.test(message.text) ? "[password]" : message.text,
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
    // A shared contact card or contact list (lib/onboarding/contacts.ts) is answered on its own.
    const contactsReply = message.files?.length ? await importContactFiles(created, message.files) : null
    const reply = contactsReply ? { text: contactsReply, introId: null } : await decideReply({ store, user: created, chatId: chat.id, text: message.text, messenger, now, introId: input.introId })
    const sent = await send(message.from, reply.text)
    acknowledged = true
    await store.insertMessage({
      chatId: chat.id,
      senderId: null,
      direction: "out",
      body: reply.text,
      linqMessageId: sent.messageId,
      introId: reply.introId,
    })
    // First text ever: StanOS's contact card follows the reply, so its texts show its name and logo.
    if (!existing && !message.from.startsWith("x:") && send === sendLinqMessage) void sendContactCard(message.from).catch(() => undefined)
    // The reply is already delivered: on the Linq webhook, due jobs (asks, scrapes) run after it
    // without holding the webhook open (Linq gives up at 10 s). runDue shares one in-flight run,
    // so overlapping texts never run jobs twice. A job failure must not make Linq redeliver this
    // text. Injected senders (tests, web, X) still wait, so their job texts land in order.
    const jobs = runDue(store, messenger, now).catch((error) => console.error("[jobs] runDue after reply failed:", error))
    if (send !== sendLinqMessage) await jobs
    return { status: "replied", userId: created.id, createdUser: !existing, reply: reply.text }
  } catch (error) {
    if (!acknowledged && input.keepOnError) {
      const fallback = "I couldn't answer that just now. Your message is here. Send it again in a moment."
      await store.insertMessage({
        chatId: chat.id,
        senderId: null,
        direction: "out",
        body: fallback,
        linqMessageId: `web-error-${input.deliveryId}`,
        introId: input.introId ?? null,
      })
      return { status: "replied", userId: created.id, createdUser: !existing, reply: fallback }
    }
    if (!acknowledged) {
      // A Linq text: say so instead of going silent, and keep the delivery claimed so a retry
      // never runs the same text twice. Only if even this send fails does Linq get to retry.
      console.error("[inbound] reply failed:", error)
      const fallback = "Sorry, I hit a snag. Try that again in a moment?"
      const sent = await send(message.from, fallback).catch(() => null)
      if (sent) {
        try {
          await store.insertMessage({ chatId: chat.id, senderId: null, direction: "out", body: fallback, linqMessageId: sent.messageId, introId: null })
        } catch {
          // The fallback is delivered; a failed log line must not make Linq resend the text.
        }
        return { status: "replied", userId: created.id, createdUser: !existing, reply: fallback }
      }
      await store.deleteMessageByLinqId(message.messageId)
      await store.releaseEvent(input.deliveryId)
    }
    throw error
  }
}

async function decideReply(input: {
  store: LiveStore
  user: UserRow
  chatId: string
  text: string
  messenger: { send: (to: string, text: string) => Promise<SentMessage>; group: (phones: string[], text: string) => Promise<SentMessage> }
  now: Date
  introId?: string
}): Promise<{ text: string; introId: string | null }> {
  if (input.introId) {
    const intro = await input.store.findIntro(input.introId)
    if (!intro || intro.user_id !== input.user.id) throw new Error("Introduction not found")
    const reviewed = await routeReview({ ...input, introId: intro.id })
    if (reviewed) return { text: reviewed.reply, introId: reviewed.introId }
    const previewOnly = /^preview[.!]?$/i.test(input.text.trim())
    const answer = previewOnly ? "yes" : shortReply(input.text)
    if (answer) {
      const routed = await routeShortReply({ ...input, answer, introId: intro.id, previewOnly })
      if (routed) return { text: routed.reply, introId: routed.introId }
    }
    // A new request ends the review (routeReview skips the intro): answer it as a new ask instead of dropping it.
    const status = (await input.store.findIntro(intro.id))?.status
    if (status === "proposed" || status === "reviewing") return { text: "Open your StanOS thread to start a new request.", introId: intro.id }
  }
  // Feedback (lib/feedback.ts): the answer to "What should I have said?", or "feedback: …".
  const fb = await feedbackText(input.store, input.user, input.text, input.now)
  if (fb) return { text: fb, introId: null }
  // Team testing: "/reset" and "/team" (lib/onboarding/reset.ts).
  const reset = await resetCommand(input.store, input.user.phone, input.text)
  if (reset) return { text: reset, introId: null }
  // Works at any point, sign-up included.
  if (WHAT_DO_YOU_KNOW.test(input.text)) return { text: await whatDoYouKnow(input.store, input.user), introId: null }
  // What StanOS says about you in intros, and how much (lib/account/about-me.ts).
  if (ABOUT_COMMAND.test(input.text)) return { text: aboutCommand(input.user, input.text), introId: null }
  if (SHARE_COMMAND.test(input.text)) return { text: shareCommand(input.user.id, input.text), introId: null }
  if (CONTACTS_ASK.test(input.text)) return { text: CONTACTS_HOW, introId: null }
  if (OPEN_COMMAND.test(input.text)) return { text: setOpenness(input.user.person_id, input.text), introId: null }
  if (RESEARCH_COMMAND.test(input.text)) {
    return { text: (await queueResearch(input.store, input.user.id, input.now)) ? "On it: I'm looking up the people you know best. I'll text you what I find in a minute or two." : "Research isn't switched on for this StanOS yet.", introId: null }
  }
  // Stan payment links (lib/stan/links.ts).
  if (MY_STAN.test(input.text)) return { text: myStan(input.user), introId: null }
  if (CONNECT_STAN.test(input.text)) return { text: await connectStan(input.user, input.text, input.now, input.store), introId: null }
  if (SEND_LINK.test(input.text)) return { text: await sendStanLink({ store: input.store, user: input.user, text: input.text, messenger: input.messenger, now: input.now }), introId: null }
  if (handleEditText(input.text, input.user.id) && !await continueSignupPending(input)) {
    const edits = parseSocials(handleEditText(input.text, input.user.id)!)
    if (edits.length) {
      const kept = (await input.store.listHandles(input.user.person_id)).filter((h) => !edits.some((e) => e.platform === h.platform))
      await input.store.setHandles(input.user.person_id, [...kept.map((h) => ({ platform: h.platform, handle: h.handle })), ...edits])
      const ig = edits.find((e) => e.platform === "instagram")?.handle, x = edits.find((e) => e.platform === "x")?.handle
      if (ig || x) await input.store.enqueueJob({ kind: "scrape", userId: input.user.id, runAt: input.now.toISOString(), payload: { ...(ig ? { instagram: ig } : {}), ...(x ? { x } : {}) } })
      return { text: savedHandles(edits).replace(" To fix or add one later, text it with its app, like \"x @name\".", ""), introId: null }
    }
  }
  if (SYNC_X.test(input.text)) return { text: await syncX(input.store, input.user, input.now), introId: null }
  // StanOS cards (lib/cards): "my card" / "card for @x", and onboarding someone who scanned one.
  if (CARD_COMMAND.test(input.text)) return { text: await cardCommand(input.store, input.user, input.text), introId: null }
  if (GROUP_COMMAND.test(input.text)) return { text: await groupCommand(input.store, input.user, input.text, input.messenger), introId: null }
  if (SPOT_COMMAND.test(input.text)) return { text: await spotCommand(input.user, input.text, input.messenger), introId: null }
  // A YES or NO to "OK to share your number for Luke's group?", unless an intro ask is open.
  if (!await openAskFor(input.store, input.user.person_id)) {
    const consent = await routeGroupConsent({ store: input.store, user: input.user, text: input.text, messenger: input.messenger })
    if (consent) return consent
    const spot = await routeSpot({ store: input.store, user: input.user, text: input.text, messenger: input.messenger, now: input.now })
    if (spot) return spot
  }
  const carded = await routeCard({ store: input.store, user: input.user, text: input.text, messenger: input.messenger, now: input.now })
  if (carded) return carded

  const picked = await routePick(input); if (picked) return { text: picked.reply, introId: picked.introId } // "1"/"2" after "Which one?"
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

  const handles = await input.store.listHandles(input.user.person_id)
  // X already knows who this is: their X handle is enough (lib/x saves it after the first DM).
  // Instagram is optional, asked once; SKIP or anything else moves on. Typed input never replaces
  // the X-confirmed handle.
  if (input.user.phone.startsWith("x:")) {
    const hasIg = handles.some((handle) => handle.platform === "instagram")
    const hasX = handles.some((handle) => handle.platform === "x")
    const asking = Boolean(cacheGet<boolean>("x-ig-ask", input.user.id))
    if (!hasIg && !input.user.socials_skipped && (asking || !hasX)) {
      if (await openAskFor(input.store, input.user.person_id)) return { text: "Just reply YES or NO.", introId: null }
      const relay = (await pendingRelays(input.store, input.user.person_id))[0]
      const typed = xDmHandles(input.text)
      if (relay && !typed.instagram && !typed.x) return { text: await relayReminder(input.store, relay), introId: null }
      if (/^\s*(skip|none|no|nope|no thanks|not now|later)\s*[.!]?\s*$/i.test(input.text)) {
        cacheSet("x-ig-ask", input.user.id, null, 1)
        await input.store.updateUser(input.user.id, { socialsSkipped: true })
        const offer = offerConnections(input.user, input.now)
        return { text: offer ? `No problem.\n\n${offer}` : "No problem. Text me who you want to meet.", introId: null }
      }
      const x = hasX ? undefined : typed.x
      if (typed.instagram || x) {
        cacheSet("x-ig-ask", input.user.id, null, 1)
        await input.store.setHandles(input.user.person_id, [
          ...handles.map((handle) => ({ platform: handle.platform, handle: handle.handle })),
          ...(typed.instagram ? [{ platform: "instagram", handle: typed.instagram }] : []),
          ...(x ? [{ platform: "x", handle: x }] : []),
        ])
        const payload = { ...(typed.instagram ? { instagram: typed.instagram } : {}), ...(x ? { x } : {}) }
        await input.store.enqueueJob({ kind: "scrape", userId: input.user.id, runAt: input.now.toISOString(), payload })
        const offer = offerConnections(input.user, input.now)
        return { text: offer ? `On it.\n\n${offer}` : "On it.", introId: null }
      }
      if (!asking) {
        cacheSet("x-ig-ask", input.user.id, true, 24 * 3_600_000)
        return { text: "Hey! I'm StanOS. I've got your X. Want me to use your Instagram too? Text your handle, like @name, or SKIP.", introId: null }
      }
      // Asked once and this isn't an answer: X is enough, so answer it normally.
      cacheSet("x-ig-ask", input.user.id, null, 1)
    }
  }

  // The answer to "Which app is @name on?": "ig" becomes "ig @name".
  const askedApp = cacheGet<string>("ask-app", input.user.id)
  const app = askedApp ? appAnswer(input.text) : null
  if (askedApp) cacheSet("ask-app", input.user.id, null, 1)
  const signupText = app && askedApp ? `${app} @${askedApp}` : input.text

  const signup = continueSignup(
    {
      name: input.user.name,
      email: input.user.email ?? null,
      hasPassword: Boolean(input.user.password_hash),
      socialsSkipped: input.user.socials_skipped,
      emailSkipped: Boolean(cacheGet<boolean>("email-skipped", input.user.id)),
      pendingRequest: cacheGet<string>("signup-ask", input.user.id) ?? null,
      handles: handles.flatMap((handle) =>
        handle.platform === "instagram" || handle.platform === "x" || handle.platform === "linkedin" || handle.platform === "tiktok"
          ? [{ platform: handle.platform, handle: handle.handle }]
          : [],
      ),
    },
    signupText,
  )
  if (!signup.done && signup.askApp) cacheSet("ask-app", input.user.id, signup.askApp, 3_600_000)
  // A first text that was a request (before their name): answered once sign-up is done.
  if (!signup.done && signup.pendingRequest) cacheSet("signup-ask", input.user.id, signup.pendingRequest, 24 * 3_600_000)
  const savedAsk = signup.done ? null : cacheGet<string>("signup-ask", input.user.id) ?? null
  if (!signup.done && signup.passThrough) {
    // Someone answering an ask, or deciding on a relay, still gets that question first.
    if (await openAskFor(input.store, input.user.person_id)) return { text: "Just reply YES or NO.", introId: null }
    const pendingRelay = (await pendingRelays(input.store, input.user.person_id))[0]
    if (pendingRelay) return { text: await relayReminder(input.store, pendingRelay), introId: null }
    // Mid sign-up, but this is a real message: skip the optional steps and let the agent answer.
    if (signup.emailSkipped) cacheSet("email-skipped", input.user.id, true, null)
    if (signup.socialsSkipped) await input.store.updateUser(input.user.id, { socialsSkipped: true })
    if (signup.socialsSkipped) void tellOwnerSignedUp(input.store, input.user, [], input.messenger).catch(() => undefined)
    // The request saved from their first text goes in first; this one then refines it or replaces it below.
    if (savedAsk) {
      cacheSet("signup-ask", input.user.id, null, 1)
      await input.store.insertRequest({ userId: input.user.id, text: savedAsk, goal: parseRules(savedAsk) })
    }
  } else if (!signup.done) {
    // Someone answering an ask, or deciding on a relay, is never sent into sign-up.
    if (await openAskFor(input.store, input.user.person_id)) return { text: "Just reply YES or NO.", introId: null }
    const relay = (await pendingRelays(input.store, input.user.person_id))[0]
    const advancing = Boolean(signup.name || signup.email || signup.password || signup.handles?.length || signup.socialsSkipped || signup.emailSkipped)
    if (relay && !advancing) return { text: await relayReminder(input.store, relay), introId: null }
    if (signup.emailSkipped) cacheSet("email-skipped", input.user.id, true, null)
    if (signup.name || signup.email || signup.password || signup.socialsSkipped) {
      await input.store.updateUser(input.user.id, {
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
      await input.store.setHandles(input.user.person_id, signup.handles)
      const instagram = signup.handles.find((handle) => handle.platform === "instagram")?.handle
      const x = signup.handles.find((handle) => handle.platform === "x")?.handle
      if (instagram || x) {
        await input.store.enqueueJob({
          kind: "scrape",
          userId: input.user.id,
          runAt: input.now.toISOString(),
          payload: { ...(instagram ? { instagram } : {}), ...(x ? { x } : {}) },
        })
      }
    }
    // Sign-up finished this turn: offer what can be connected, and tell whoever's card brought them in.
    const finished = Boolean(signup.handles?.length || signup.socialsSkipped)
    if (finished) void tellOwnerSignedUp(input.store, { ...input.user, name: signup.name ?? input.user.name }, signup.handles ?? [], input.messenger).catch(() => undefined)
    const offer = finished ? offerConnections(input.user, input.now) : null
    if (finished && savedAsk) {
      // Now answer the request from their first text, once.
      cacheSet("signup-ask", input.user.id, null, 1)
      const open = (await input.store.listOpenRequests(input.user.id))[0]
      if (open) await input.store.updateRequest(open.id, { status: "done" })
      await input.store.insertRequest({ userId: input.user.id, text: savedAsk, goal: parseRules(savedAsk) })
      const turned = await runAgent({ store: input.store, userId: input.user.id, chatId: input.chatId, now: input.now })
      const head = signup.reply.replace(/\s*Text me who you want to meet\.$/, "")
      return { text: [head, `Now, your ask: ${turned.reply}`, offer].filter(Boolean).join("\n\n"), introId: turned.introId }
    }
    return { text: offer ? `${signup.reply}\n\n${offer}` : signup.reply, introId: null }
  }

  // Opting in (lib/onboarding/optin.ts): the reply to the offer, "web login", what StanOS knows.
  const webLogin = await routeWebLogin(input.store, input.user, input.text, async (email, password) => {
    const user = (await input.store.findUserById(input.user.id)) ?? input.user
    // X DMs and iMessage emails have no phone number: their web account has none either.
    const phone = textPhone(user.phone)
    try {
      await createAccount({ name: user.name ?? "StanOS user", email, password, phone: phone ?? "", textUserId: user.id })
    } catch (error) {
      if (error instanceof EmailTakenError) return "That email already has a web login, so I didn't make one. Text \"web login\" to try another email."
      if (error instanceof PhoneInvalidError) return "I couldn't make a web login for this number. Sign up on the web instead."
      throw error
    }
    await input.store.updateUser(user.id, { password: await hashPassword(password) })
    return `Done. Log in on the web with ${email} and that password. You can delete that message now.`
  })
  if (webLogin) return { text: webLogin, introId: null }
  if (WEB_LOGIN.test(input.text)) return { text: await startWebLogin(input.store, input.user), introId: null }
  if (!await openAskFor(input.store, input.user.person_id)) {
    const opted = await routeOptin(input.store, input.user, input.text, input.now)
    if (opted) return { text: opted, introId: null }
  }
  if (DISCONNECT.test(input.text)) return { text: await disconnect(input.store, input.user, input.text), introId: null }
  if (CONNECT_EVENTBRITE.test(input.text)) return { text: await startEventbriteConnect(input.store, input.user, input.now), introId: null }
  if (CONNECT_OUTLOOK.test(input.text)) return { text: await startOutlookConnect(input.store, input.user, input.now), introId: null }

  // "connect google": Gmail, Calendar and Contacts sync through Composio (lib/sync).
  if (CONNECT_GOOGLE.test(input.text)) return { text: await startGoogleConnect(input.store, input.user, input.now), introId: null }

  // A bare YES or NO with nothing waiting on it (every ask, card and offer was checked above).
  // If StanOS's last message asked a question, it's the answer: the agent takes it. Otherwise
  // it's stray, and a new request would make no sense.
  if (/^\s*(yes|yeah|yep|yup|no|nope|nah)\s*[.!]*\s*$/i.test(input.text)
    && !(await input.store.listOpenIntros(input.user.id)).length
    && !(await input.store.listIntros()).some((i) => (i.friend_id === input.user.person_id || i.target_id === input.user.person_id) && !["connected", "declined", "expired", "skipped"].includes(i.status))) {
    const last = (await input.store.snapshot()).messages.filter((m) => m.chat_id === input.chatId && m.direction === "out").sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1)
    if (last && !/\?|YES or NO|reply|text "/i.test(last.body ?? "")) return { text: "Nothing's waiting on you right now. Who do you want to meet?", introId: null }
  }
  if (input.text.trim()) {
    // A new ask closes the open request; a follow-up ("make it 50k+") refines it.
    const parsed = parseRules(input.text)
    const open = (await input.store.listOpenRequests(input.user.id))[0]
    if (open && !isNewAsk(parsed)) {
      await input.store.updateRequest(open.id, { text: `${open.text}\n${input.text}`, goal: mergeGoal(open.goal as Partial<Goal> | null, parsed) })
    } else {
      if (open) await input.store.updateRequest(open.id, { status: "done" })
      await input.store.insertRequest({ userId: input.user.id, text: input.text, goal: parsed })
    }
  }
  const turned = await runAgent({ store: input.store, userId: input.user.id, chatId: input.chatId, now: input.now })
  const nudge = await noPathNudge(input.store, input.user, turned.reply)
  return { text: nudge ? `${turned.reply}\n\n${nudge}` : turned.reply, introId: turned.introId }
}

/**
 * An edit to the sender's own handle: "my ig is @foo", "my x: @bar", "change my instagram to
 * instagram.com/foo". It must say it's theirs: a bare "x @davies" or a pasted profile link is
 * usually someone they want to reach, and "my ig is down" isn't a handle. Returns the text to
 * parse ("instagram @foo"), or null to let the agent have it.
 */
function handleEditText(text: string, userId: string): string | null {
  const m = text.match(OWN_HANDLE_EDIT)
  if (m) return m[3] ?? `${m[1]} @${m[2] ?? m[4]}`
  // Answering "Which app is @name on?" with "ig @name" is theirs too.
  if (cacheGet<string>("ask-app", userId) && HANDLE_EDIT.test(text)) return text
  return null
}
const OWN_HANDLE_EDIT = /^(?!.*\b(?:to|is)\s+(?:private|public)\b)\s*(?:(?:change|update|set|fix)\s+)?my\s+(instagram|insta|ig|x|twitter|tiktok|tt|linkedin|li)(?:\s+(?:handle|username|account|profile))?(?:\s*(?:is(?:\s+now)?|:|=|to)?\s*@([\w.-]+)|\s*(?:is(?:\s+now)?|:|=|to)?\s*((?:https?:\/\/)?(?:www\.)?(?:instagram|x|twitter|tiktok|linkedin)\.com\/\S+)|(?:\s*[:=]\s*|\s+to\s+)([\w.-]+))\s*[.!]?\s*$/i

/** "x @name" or a profile link, with nothing saying whose: only as the answer to a which-app question. */
const HANDLE_EDIT = /^\s*(?:my\s+)?(?:instagram|insta|ig|x|twitter|tiktok|tt|linkedin|li)\b\s*(?:is|:|=)?\s*@?[\w.-]+\s*$|^\s*(?:https?:\/\/)?(?:www\.)?(?:instagram|x|twitter|tiktok|linkedin)\.com\/\S+\s*$/i

/** Handles typed in an X DM: labeled ("ig @a"), or bare: one is Instagram, two are Instagram then X. */
function xDmHandles(text: string): { instagram?: string; x?: string } {
  const labeled = parseSocials(text)
  if (labeled.length) return { instagram: labeled.find((h) => h.platform === "instagram")?.handle, x: labeled.find((h) => h.platform === "x")?.handle }
  const bare = [...text.matchAll(/@([a-z0-9._]+)/gi)].map((match) => match[1].toLowerCase())
  // Only a reply that is just the handles: "intro me to @sam" is a request, not an answer.
  const rest = text.replace(/@[a-z0-9._]+/gi, "").replace(/\b(and|my|ig|insta|instagram|is|it'?s)\b|[\s,.;:!&+/-]/gi, "")
  if (!bare.length || bare.length > 2 || rest) return {}
  return { instagram: bare[0], x: bare[1] }
}

/** Still mid-sign-up: the sign-up step owns handle texts then. */
async function continueSignupPending(input: { store: LiveStore; user: UserRow }): Promise<boolean> {
  const handles = await input.store.listHandles(input.user.person_id)
  return handles.length === 0 && !input.user.socials_skipped
}
