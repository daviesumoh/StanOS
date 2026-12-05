// Joins Contact rows from every source into one person each (issue #1 task 3).
//
// Rows are the same person if they share a handle on the same platform, an email, or a phone.
// After that, groups with the same full name (two or more words) merge too, unless they hold
// different handles on the same platform: two "Sam Lee"s with different Instagrams stay apart.
// A one-word name ("Sam") never merges on name alone.

import { createHash } from "node:crypto"
import type { Contact, Handle, Platform, Source } from "./types.ts"
import { later, normName } from "./util.ts"

export interface Merged {
  key: string // stable id from the strongest identifier
  name: string | null
  handles: Handle[]
  emails: string[]
  phones: string[]
  org: string | null
  role: string | null
  sources: Source[]
  i_follow: boolean
  follows_me: boolean
  dm_count: number
  last_dm_at: string | null
  comment_count: number
  like_count: number
  met_count: number
  last_met_at: string | null
  email_count: number
  last_email_at: string | null
  connected_on: string | null
  /** True when two groups were joined only because their full names matched. */
  merged_by_name: boolean
}

export interface Self {
  handles?: Handle[]
  emails?: string[]
  phones?: string[]
  name?: string | null
}

const hkey = (h: Handle) => `h:${h.platform}:${h.handle.toLowerCase()}`

function keysOf(c: Contact): string[] {
  return [...c.handles.map(hkey), ...c.emails.map((e) => `e:${e.toLowerCase()}`), ...c.phones.map((p) => `p:${p}`)]
}

/** Drops rows that are the user themself (their own handles, emails or phones). */
function isSelf(c: Contact, self: Self): boolean {
  const mine = new Set(keysOf({ source: "manual", name: null, handles: self.handles ?? [], emails: self.emails ?? [], phones: self.phones ?? [] }))
  return keysOf(c).some((k) => mine.has(k))
}

export function mergeContacts(rows: Contact[], self: Self = {}): Merged[] {
  const list = rows.filter((c) => !isSelf(c, self) && (c.name || keysOf(c).length))
  const parent = list.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const join = (a: number, b: number) => { parent[root(a)] = root(b) }

  // 1. Strong identifiers.
  const owner = new Map<string, number>()
  list.forEach((c, i) => {
    for (const k of keysOf(c)) {
      const j = owner.get(k)
      if (j === undefined) owner.set(k, i)
      else join(i, j)
    }
  })

  // 2. Full names, unless the groups conflict on a platform handle.
  const handlesOf = (r: number) => {
    const m = new Map<Platform, Set<string>>()
    list.forEach((c, i) => {
      if (root(i) !== r) return
      for (const h of c.handles) (m.get(h.platform) ?? m.set(h.platform, new Set()).get(h.platform)!).add(h.handle.toLowerCase())
    })
    return m
  }
  const conflict = (a: Map<Platform, Set<string>>, b: Map<Platform, Set<string>>) =>
    [...a].some(([p, s]) => b.has(p) && ![...s].some((h) => b.get(p)!.has(h)))

  const byName = new Map<string, number[]>()
  list.forEach((c, i) => {
    const n = normName(c.name)
    if (n.split(" ").length >= 2) (byName.get(n) ?? byName.set(n, []).get(n)!).push(i)
  })
  const byNameJoined = new Set<number>()
  for (const idx of byName.values()) {
    const roots = [...new Set(idx.map(root))]
    if (roots.length < 2) continue
    const hs = roots.map(handlesOf)
    const clean = roots.every((_, a) => roots.every((__, b) => a >= b || !conflict(hs[a], hs[b])))
    if (!clean) continue
    for (const r of roots.slice(1)) { join(r, roots[0]); byNameJoined.add(roots[0]) }
  }

  const groups = new Map<number, Contact[]>()
  list.forEach((c, i) => (groups.get(root(i)) ?? groups.set(root(i), []).get(root(i))!).push(c))

  const out: Merged[] = []
  const nameKeys = new Map<string, number>() // two separate "Sam"s get n:sam and n:sam#2
  for (const [r, cs] of groups) {
    const uniq = <T>(xs: T[], k: (x: T) => string) => [...new Map(xs.map((x) => [k(x), x])).values()]
    const handles = uniq(cs.flatMap((c) => c.handles), hkey).map((h) => ({ ...h, handle: h.handle.toLowerCase() }))
    const emails = uniq(cs.flatMap((c) => c.emails.map((e) => e.toLowerCase())), (e) => e)
    const phones = uniq(cs.flatMap((c) => c.phones), (p) => p)
    // Longest name wins: "Priya Shah" over "Priya" over a handle.
    const name = cs.map((c) => c.name?.trim()).filter(Boolean).sort((a, b) => b!.length - a!.length)[0] ?? null
    const sum = (f: (c: Contact) => number | undefined) => cs.reduce((s, c) => s + (f(c) ?? 0), 0)
    const max = (f: (c: Contact) => string | null | undefined) => cs.reduce<string | null>((m, c) => later(m, f(c)), null)
    const min = (f: (c: Contact) => string | null | undefined) =>
      cs.map(f).filter((x): x is string => Boolean(x)).sort()[0] ?? null
    let strongest = [...handles.map(hkey), ...emails.map((e) => `e:${e}`), ...phones.map((p) => `p:${p}`)].sort()[0]
    if (!strongest) {
      const base = `n:${normName(name)}`
      const k = (nameKeys.get(base) ?? 0) + 1
      nameKeys.set(base, k)
      strongest = k === 1 ? base : `${base}#${k}`
    }
    out.push({
      key: strongest,
      name,
      handles,
      emails,
      phones,
      org: cs.find((c) => c.org)?.org ?? null,
      role: cs.find((c) => c.role)?.role ?? null,
      sources: [...new Set(cs.map((c) => c.source))].sort(),
      i_follow: cs.some((c) => c.i_follow),
      follows_me: cs.some((c) => c.follows_me),
      dm_count: sum((c) => c.dm_count),
      last_dm_at: max((c) => c.last_dm_at),
      comment_count: sum((c) => c.comment_count),
      like_count: sum((c) => c.like_count),
      met_count: sum((c) => c.met_count),
      last_met_at: max((c) => c.last_met_at),
      email_count: sum((c) => c.email_count),
      last_email_at: max((c) => c.last_email_at),
      connected_on: min((c) => c.connected_on),
      merged_by_name: byNameJoined.has(r),
    })
  }
  return out.sort((a, b) => strength(b) - strength(a) || (a.name ?? "").localeCompare(b.name ?? ""))
}

/** Rough tie strength, only for ordering output and the CLI summary (ranking has its own). */
export function strength(m: Merged): number {
  return m.dm_count * 3 + m.met_count * 4 + m.email_count * 2 + m.comment_count + m.like_count * 0.2 +
    (m.i_follow && m.follows_me ? 5 : m.i_follow || m.follows_me ? 1 : 0) + m.sources.length
}

/** Deterministic UUID for a merged person, so re-running an import keeps ids stable. */
export function personId(key: string): string {
  const h = createHash("sha256").update(key).digest("hex")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}
