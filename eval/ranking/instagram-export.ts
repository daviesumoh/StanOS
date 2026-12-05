// Eval-only loader: Instagram "Download your information" export (JSON) -> the user's
// `connections` rows (docs/2-data-model.md), plus comment and like counts for the eval's
// variants. Davies's export parser (#1 task 8) is the real one; this lets the ranking eval run
// on a real network before it lands.
//
// Usage: node eval/ranking/instagram-export.ts <export dir> <out.json>
//
// Reads, wherever they sit in the export:
//   followers_*.json, following.json      -> follows (both directions)
//   close_friends.json                     -> confirmed (you marked them close)
//   post_comments_*.json, reels_comments.json -> comment (you -> post owner)
//   liked_posts.json, liked_comments.json, story_likes.json -> like (you -> owner)
//   messages/inbox/*/message_*.json        -> dm (both directions, 1:1 threads only)

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
type PersonId = string;
interface Person { id: PersonId; name: string; handle?: string }
interface Edge {
  from: PersonId; to: PersonId; kind: 'follows' | 'dm' | 'comment' | 'like' | 'confirmed';
  count: number; last_at: string | null; first_at?: string | null; source: string; confidence: number;
}

/** One `connections` row, keyed by Instagram handle, plus engagement counts. */
export interface ConnectionRow {
  person_id: PersonId; // "ig:<handle>"
  name: string;
  i_follow: boolean;
  follows_me: boolean;
  dm_count: number;
  last_dm_at: string | null;
  comment_count: number; // the user's comments on their posts (the export only has outgoing)
  like_count: number;
  close_friend: boolean;
}

export function toConnections(r: LoadResult): ConnectionRow[] {
  const me = r.user;
  const rows = new Map<PersonId, ConnectionRow>();
  const row = (id: PersonId) => {
    let x = rows.get(id);
    if (!x) {
      x = { person_id: id, name: r.people[id]?.name ?? id, i_follow: false, follows_me: false, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0, close_friend: false };
      rows.set(id, x);
    }
    return x;
  };
  for (const e of r.edges) {
    const other = e.from === me ? e.to : e.to === me ? e.from : null;
    if (!other) continue;
    const x = row(other);
    if (e.kind === 'follows') { if (e.from === me) x.i_follow = true; else x.follows_me = true; }
    else if (e.kind === 'dm') { x.dm_count += e.count; if (e.last_at && (!x.last_dm_at || e.last_at > x.last_dm_at)) x.last_dm_at = e.last_at; }
    else if (e.kind === 'comment') x.comment_count += e.count;
    else if (e.kind === 'like') x.like_count += e.count;
    else if (e.kind === 'confirmed') x.close_friend = true;
  }
  return [...rows.values()];
}

export interface LoadResult {
  user: PersonId;
  edges: Edge[];
  people: Record<PersonId, Person>;
  stats: Record<string, number>;
}

// Instagram writes UTF-8 bytes as if they were Latin-1 ("Ã©" for "é"). Undo that.
export function fixText(s: string): string {
  if (!/[\u0080-ÿ]/.test(s)) return s;
  try {
    const fixed = Buffer.from(s, 'latin1').toString('utf8');
    return fixed.includes('�') ? s : fixed;
  } catch {
    return s;
  }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.json')) out.push(p);
  }
  return out;
}

export function handleFrom(entry: any): string | null {
  const sld = entry?.string_list_data?.[0];
  const candidates = [sld?.value, entry?.title, sld?.href];
  for (const c of candidates) {
    if (typeof c !== 'string' || !c) continue;
    const m = c.match(/instagram\.com\/(?:_u\/)?([A-Za-z0-9._]+)/);
    const h = m ? m[1] : c;
    if (/^[A-Za-z0-9._]{1,30}$/.test(h)) return h.toLowerCase();
  }
  return null;
}

function tsOf(entry: any): number | null {
  const t = entry?.string_list_data?.[0]?.timestamp ?? entry?.timestamp;
  return typeof t === 'number' && t > 0 ? t : null;
}

const iso = (sec: number | null) => (sec ? new Date(sec * 1000).toISOString() : null);

/** Lists inside an Instagram JSON file: either a bare array or {some_key: [...]}. */
function entries(json: any): any[] {
  if (Array.isArray(json)) return json;
  if (json && typeof json === 'object') {
    for (const v of Object.values(json)) if (Array.isArray(v)) return v as any[];
  }
  return [];
}

class EdgeBuilder {
  private m = new Map<string, Edge>();
  add(from: PersonId, to: PersonId, kind: Edge['kind'], at: number | null, n = 1, confidence = 1) {
    if (from === to) return;
    const key = `${from}|${to}|${kind}`;
    const e = this.m.get(key);
    const atIso = iso(at);
    if (!e) {
      this.m.set(key, { from, to, kind, count: n, last_at: atIso, first_at: atIso, source: 'instagram_export', confidence });
      return;
    }
    if (kind !== 'follows' && kind !== 'confirmed') e.count += n;
    if (atIso && (!e.last_at || atIso > e.last_at)) e.last_at = atIso;
    if (atIso && (!e.first_at || atIso < e.first_at)) e.first_at = atIso;
  }
  list() { return [...this.m.values()]; }
}

export function loadInstagramExport(root: string, me: PersonId = 'me'): LoadResult {
  const files = walk(root);
  const b = new EdgeBuilder();
  const people: Record<PersonId, Person> = {};
  const stats: Record<string, number> = {};
  const bump = (k: string, n = 1) => (stats[k] = (stats[k] ?? 0) + n);
  const id = (h: string) => `ig:${h}`;
  const touch = (h: string, name?: string) => {
    const pid = id(h);
    if (!people[pid]) people[pid] = { id: pid, name: name ?? h, handle: h };
    else if (name && people[pid].name === h) people[pid].name = name;
    return pid;
  };
  const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'));

  for (const f of files) {
    const name = basename(f);
    if (/^followers(_\d+)?\.json$/.test(name)) {
      for (const e of entries(read(f))) {
        const h = handleFrom(e);
        if (h) { b.add(touch(h), me, 'follows', tsOf(e)); bump('followers'); }
      }
    } else if (/^following(_\d+)?\.json$/.test(name)) {
      for (const e of entries(read(f))) {
        const h = handleFrom(e);
        if (h) { b.add(me, touch(h), 'follows', tsOf(e)); bump('following'); }
      }
    } else if (name === 'close_friends.json') {
      for (const e of entries(read(f))) {
        const h = handleFrom(e);
        if (h) { b.add(me, touch(h), 'confirmed', tsOf(e), 1, 0.9); bump('close_friends'); }
      }
    } else if (/^(post_comments(_\d+)?|reels_comments)\.json$/.test(name)) {
      for (const e of entries(read(f))) {
        const smd = e?.string_map_data ?? {};
        const owner = smd['Media Owner']?.value ?? smd['Media owner']?.value;
        const t = smd['Time']?.timestamp ?? null;
        if (typeof owner === 'string' && owner) {
          b.add(me, touch(owner.toLowerCase()), 'comment', t);
          bump('comments');
        }
      }
    } else if (/^(liked_posts|liked_comments|story_likes)\.json$/.test(name)) {
      for (const e of entries(read(f))) {
        // Newer exports: label_values with an "Owner" / username entry.
        let h: string | null = null;
        const lv = e?.label_values;
        if (Array.isArray(lv)) {
          const owner = lv.find((x: any) => /owner|username/i.test(x?.label ?? ''));
          const v = owner?.value ?? owner?.dict?.[0]?.dict?.find?.((d: any) => /user/i.test(d?.label))?.value;
          if (typeof v === 'string') h = v.toLowerCase();
        }
        h ??= typeof e?.title === 'string' && e.title ? e.title.toLowerCase() : null;
        if (h && /^[a-z0-9._]{1,30}$/.test(h)) {
          b.add(me, touch(h), 'like', tsOf(e) ?? e?.timestamp ?? null);
          bump(name.replace('.json', ''));
        }
      }
    }
  }

  // DMs. The user's display name is the participant present in the most threads.
  const threads = files.filter((f) => /[\\/]inbox[\\/][^\\/]+[\\/]message_\d+\.json$/.test(f));
  const byThread = new Map<string, any[]>();
  for (const f of threads) {
    const dir = dirname(f);
    const l = byThread.get(dir) ?? [];
    l.push(read(f));
    byThread.set(dir, l);
  }
  const seenIn = new Map<string, number>();
  for (const parts of byThread.values()) {
    const names = new Set<string>();
    for (const j of parts) for (const p of j.participants ?? []) names.add(fixText(p.name));
    for (const n of names) seenIn.set(n, (seenIn.get(n) ?? 0) + 1);
  }
  const myName = [...seenIn.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

  for (const [dir, parts] of byThread) {
    const participants = new Set<string>();
    for (const j of parts) for (const p of j.participants ?? []) participants.add(fixText(p.name));
    if (participants.size !== 2) { bump('dm_group_threads_skipped'); continue; }
    const other = [...participants].find((n) => n !== myName);
    // Thread folder is "<handle>_<digits>".
    const folder = basename(dir);
    const h = folder.replace(/_\d+$/, '').toLowerCase();
    if (!other || !/^[a-z0-9._]{1,30}$/.test(h)) { bump('dm_threads_unmatched'); continue; }
    const pid = touch(h, other);
    let mine = 0, theirs = 0, lastMine: number | null = null, lastTheirs: number | null = null;
    for (const j of parts) {
      for (const m of j.messages ?? []) {
        const t = typeof m.timestamp_ms === 'number' ? Math.floor(m.timestamp_ms / 1000) : null;
        if (fixText(m.sender_name ?? '') === myName) {
          mine++;
          if (t && (!lastMine || t > lastMine)) lastMine = t;
        } else {
          theirs++;
          if (t && (!lastTheirs || t > lastTheirs)) lastTheirs = t;
        }
      }
    }
    if (mine) b.add(me, pid, 'dm', lastMine, mine);
    if (theirs) b.add(pid, me, 'dm', lastTheirs, theirs);
    bump('dm_threads');
  }

  const edges = b.list();
  stats.edges = edges.length;
  stats.people = Object.keys(people).length;
  return { user: me, edges, people, stats };
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir, out] = process.argv.slice(2);
  if (!dir || !out) {
    console.error('usage: node eval/ranking/instagram-export.ts <export dir> <out.json>');
    process.exit(1);
  }
  const r = loadInstagramExport(dir, 'me');
  const rows = toConnections(r);
  writeFileSync(out, JSON.stringify(rows, null, 2));
  console.log(JSON.stringify(r.stats, null, 2));
  console.log(`wrote ${rows.length} connections to ${out}`);
}
