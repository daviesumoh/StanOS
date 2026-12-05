// Build the candidates to label: for each target, every connection with a follow either way.
//
// Usage: node eval/ranking/build-candidates.ts <connections.json> <targets.json> <out.json>
//
// connections.json: from instagram-export.ts (or Davies's scrape, same shape).
// targets.json: hand-filled until Davies's following-list scrapes exist. See targets.example.json.

import { readFileSync, writeFileSync } from 'node:fs';
import type { ConnectionRow } from './instagram-export.ts';
import type { EvalCandidate } from './variants.ts';

export interface TargetsFile {
  targets: {
    id: string; // "ig:<handle>"
    name: string;
    following_count?: number;
    follows: string[]; // handles the target follows (only your connections matter)
    followed_by: string[]; // handles of your connections who follow the target
    introduced_by?: string[]; // friends who have introduced you or others to them before
  }[];
  contacts?: string[]; // handles of connections who are also in your phone contacts
  stanos_users?: string[];
  friend_following?: Record<string, number>; // handle -> how many accounts they follow
}

export interface CandidatesFile {
  generated_at: string;
  targets: { target_id: string; target_name: string; candidates: EvalCandidate[] }[];
}

const h = (id: string) => id.replace(/^ig:/, '').toLowerCase();
const EMPTY = { open_asks: 0, last_asked_at: null, yes_count: 0, answered_count: 0 };

export function buildCandidates(conns: ConnectionRow[], t: TargetsFile): CandidatesFile {
  const contacts = new Set((t.contacts ?? []).map(h));
  const users = new Set((t.stanos_users ?? []).map(h));
  return {
    generated_at: new Date().toISOString(),
    targets: t.targets.map((tg) => {
      const follows = new Set(tg.follows.map(h));
      const followedBy = new Set(tg.followed_by.map(h));
      const introduced = new Set((tg.introduced_by ?? []).map(h));
      const candidates = conns
        .filter((c) => h(c.person_id) !== h(tg.id))
        .filter((c) => follows.has(h(c.person_id)) || followedBy.has(h(c.person_id)) || introduced.has(h(c.person_id)))
        .map((c): EvalCandidate => {
          const handle = h(c.person_id);
          return {
            friend_id: c.person_id,
            friend_name: c.name,
            user_friend: {
              i_follow: c.i_follow,
              follows_me: c.follows_me,
              dm_count: c.dm_count,
              last_dm_at: c.last_dm_at,
              friend_is_user: users.has(handle),
            },
            friend_target: {
              connected_before: introduced.has(handle),
              target_follows_friend: follows.has(handle),
              friend_follows_target: followedBy.has(handle),
            },
            history: { ...EMPTY },
            comment_count: c.comment_count,
            like_count: c.like_count,
            in_contacts: contacts.has(handle),
            friend_following: t.friend_following?.[handle],
            target_following: tg.following_count,
          };
        });
      return { target_id: tg.id, target_name: tg.name, candidates };
    }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [connsPath, targetsPath, out] = process.argv.slice(2);
  if (!connsPath || !targetsPath || !out) {
    console.error('usage: node eval/ranking/build-candidates.ts <connections.json> <targets.json> <out.json>');
    process.exit(1);
  }
  const file = buildCandidates(JSON.parse(readFileSync(connsPath, 'utf8')), JSON.parse(readFileSync(targetsPath, 'utf8')));
  writeFileSync(out, JSON.stringify(file, null, 2));
  const n = file.targets.reduce((s, t) => s + t.candidates.length, 0);
  console.log(`${file.targets.length} targets, ${n} candidates -> ${out}. Open eval/ranking/label.html to label them.`);
}
