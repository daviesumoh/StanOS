// StanOS on encrypted X Chat (X's current DMs; the classic DM API can't see them).
//
// - Keys: /api/x/chat/setup?key=X_LOGIN_KEY generates @StanOS's keypairs with the Chat XDK,
//   registers the public half (POST /2/users/:id/public_keys) and keeps the private half on the
//   data volume. Each process imports them (chat-xdk-server, no Juicebox).
// - Inbound: an X Activity subscription for chat.received, read over GET /2/activity/stream
//   (app bearer token), decrypted with the XDK and handed to the same gateway as iMessage.
// - Outbound: encryptMessage → POST /2/chat/conversations/:id/messages; a first message to someone
//   sets up the 1:1's keys (POST /2/chat/conversations/:recipient/keys).

import { createChat, type ServerChat } from "@xdevplatform/chat-xdk-server"
import { cacheGet, cacheSet } from "@/lib/cache"
import { xAccount, xApi } from "./client"

type Stored = { blob: string; version: string; userId: string }
const KEYS = () => cacheGet<Stored>("x-chat", "keys")
export const xChatReady = () => Boolean(KEYS())

let chatP: Promise<ServerChat> | null = null

/** Public-key records for users, as GET /2/users/:id/public_keys returns them (the XDK's hook). */
async function publicKeys(userIds: string[]): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const id of userIds) {
    const r = await xApi<{ data?: unknown[] }>(`/users/${id}/public_keys?public_key.fields=public_key_version,public_key,signing_public_key,identity_public_key_signature,user_id`)
    out[id] = r.data ?? []
  }
  return out
}

/** The process's Chat XDK, with @StanOS's keys loaded and the key cache on. */
export function getChat(): Promise<ServerChat> {
  const k = KEYS()
  if (!k) return Promise.reject(new Error("X Chat keys aren't set up (/api/x/chat/setup)"))
  chatP ??= (async () => {
    const chat = await createChat()
    chat.importKeys({ keys: new Uint8Array(Buffer.from(k.blob, "base64")), signingKeyVersion: k.version })
    chat.setIdentity({ userId: k.userId, signingKeyVersion: k.version })
    chat.setCacheKeys(true)
    chat.setResolvePublicKeys(publicKeys as never)
    return chat
  })()
  return chatP
}

/** First-time setup: generate and register @StanOS's keys, then subscribe to chat.received. */
export async function setupXChat(): Promise<{ version: string; subscribed: string }> {
  const me = xAccount()
  if (!me) throw new Error("connect @StanOS first (/api/x/login)")
  let k = KEYS()
  if (!k) {
    const chat = await createChat()
    const reg = chat.generateKeypairs() as unknown as { publicKey: Record<string, string>; version?: number | string; generateVersion?: boolean }
    const pk = reg.publicKey
    const r = await xApi<{ data?: { public_key_version?: string | number; version?: string | number } }>(`/users/${me.id}/public_keys`, {
      method: "POST",
      body: {
        public_key: {
          identity_public_key_signature: pk.identityPublicKeySignature, public_key: pk.publicKey, public_key_fingerprint: pk.publicKeyFingerprint,
          registration_method: pk.registrationMethod, signing_public_key: pk.signingPublicKey, signing_public_key_signature: pk.signingPublicKeySignature,
        },
        ...(reg.version != null ? { version: reg.version } : {}),
        ...(reg.generateVersion != null ? { generate_version: reg.generateVersion } : {}),
      },
    })
    const version = String(r.data?.public_key_version ?? r.data?.version ?? reg.version ?? "1")
    chat.setIdentity({ userId: me.id, signingKeyVersion: version })
    const blob = chat.exportKeys()
    k = { blob: Buffer.from(blob).toString("base64"), version, userId: me.id }
    blob.fill(0)
    cacheSet("x-chat", "keys", k, null)
    chatP = null
  }
  let subscribed = "existing"
  try {
    await xApi(`/activity/subscriptions`, { method: "POST", body: { event_type: "chat.received", filter: { user_id: me.id }, tag: "stanos chat" } })
    subscribed = "created"
  } catch (e) {
    if (!/duplicate|already|409/i.test((e as Error).message)) throw e
  }
  return { version: k.version, subscribed }
}

const pathId = (conversationId: string) => conversationId.replace(/:/g, "-")
const convOf = (userId: string) => cacheGet<string>("x-chat-conv", userId)
const setConv = (userId: string, conversationId: string) => cacheSet("x-chat-conv", userId, conversationId, null)

/** Set up a 1:1's conversation key with this user (a first message, or a lost key after a restart). */
async function newKey(chat: ServerChat, userId: string, conversationId: string | null): Promise<string> {
  const me = KEYS()!.userId
  const prepared = await chat.prepareConversationKeyChangeAsync({ memberIds: [me, userId], ...(conversationId ? { conversationId } : {}) })
  const r = await xApi<{ data: { conversation_id: string } }>(`/chat/conversations/${conversationId ? pathId(conversationId) : userId}/keys`, {
    method: "POST",
    body: {
      conversation_key_version: prepared.conversationKeyVersion,
      conversation_participant_keys: prepared.conversationParticipantKeys.map((p) => ({ user_id: p.userId, encrypted_conversation_key: p.encryptedConversationKey, public_key_version: p.publicKeyVersion })),
      action_signatures: prepared.actionSignatures.map((s) => ({
        message_id: s.messageId, encoded_message_event_detail: s.encodedMessageEventDetail,
        message_event_signature: { signature: s.messageEventSignature.signature, public_key_version: s.messageEventSignature.publicKeyVersion, signature_version: s.messageEventSignature.signatureVersion },
      })),
    },
  })
  const id = r.data.conversation_id ?? prepared.conversationId
  setConv(userId, id)
  return id
}

/** An encrypted message to a user ("x:<id>"), in the 1:1 conversation with them. */
export async function xChatSend(to: string, text: string): Promise<{ messageId: string; chatId: string }> {
  const userId = to.replace(/^x:/, "")
  const chat = await getChat()
  let conversationId = convOf(userId) ?? (await newKey(chat, userId, null))
  let payload
  try {
    payload = chat.encryptMessage({ conversationId, text })
  } catch {
    // No key in this process (e.g. after a restart): rotate the 1:1's key and retry.
    conversationId = await newKey(chat, userId, conversationId)
    payload = chat.encryptMessage({ conversationId, text })
  }
  await xApi(`/chat/conversations/${pathId(conversationId)}/messages`, {
    method: "POST",
    body: { message_id: payload.messageId, encoded_message_create_event: payload.encodedMessageCreateEvent, encoded_message_event_signature: payload.encodedMessageEventSignature, xdk_version: payload.xdkVersion },
  })
  return { messageId: `xc:${payload.messageId}`, chatId: `xc:${conversationId}` }
}

/** One activity-stream event → a decrypted message from someone else, or null. */
export async function decryptChatEvent(body: unknown): Promise<{ id: string; senderId: string; conversationId: string; text: string } | null> {
  const data = (body as { data?: { event_type?: string; payload?: { encoded_event?: string; conversation_key_change_event?: string } } })?.data
  if (data?.event_type !== "chat.received" || !data.payload?.encoded_event) return null
  const chat = await getChat()
  if (data.payload.conversation_key_change_event) await chat.decryptEventsAsync({ events: [data.payload.conversation_key_change_event] } as never)
  let ev
  try {
    ev = chat.decryptEvent({ eventB64: data.payload.encoded_event })
  } catch {
    const r = await chat.decryptEventsAsync({ events: [data.payload.encoded_event] } as never)
    ev = r.events?.[0]?.event
  }
  const me = KEYS()!.userId
  if (!ev || ev.type !== "message" || !ev.senderId || ev.senderId === me || !ev.conversationId) return null
  const text = (ev.content as { text?: string } | undefined)?.text
  if (!text) return null
  setConv(ev.senderId, ev.conversationId)
  return { id: ev.id ?? `${ev.conversationId}:${ev.createdAtMsec}`, senderId: ev.senderId, conversationId: ev.conversationId, text }
}
