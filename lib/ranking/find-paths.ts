// find_paths (issue #3, task 3): read signals, rank, insert `proposed` intros.
//
// Reads through NetworkReader so it runs on the in-memory seed now and on Davies's
// lib/network later. The method names map to the key queries in docs/2-data-model.md.

import { rankPaths } from './rank.ts';
import { newLinkCode } from '../stan/stan.ts';
import { safeFirstName, safePhrase } from './safe-text.ts';
import type { Candidate, History, Interactions, ScoredPath, Uuid } from './rank.ts';

/** One row of the `paths_to` database function. */
export interface PathRow {
  friend_id: Uuid;
  i_follow: boolean;
  follows_me: boolean;
  dm_count: number;
  last_dm_at: string | null;
  /** From imports (calendar, email, contacts). Optional: the in-memory network may not have them. */
  met_count?: number;
  last_met_at?: string | null;
  email_count?: number;
  last_email_at?: string | null;
  in_contacts?: boolean;
  // null: unknown, because that following list wasn't scraped completely
  target_follows_friend: boolean | null;
  friend_follows_target: boolean | null;
  friend_knows_target?: 'well' | 'some' | 'contact' | null;
}

export interface NetworkReader {
  /** users.id -> the user's own people.id, so they're never their own friend or target. */
  personOf(user: Uuid): Promise<Uuid | null>;
  /** Make sure the target's following list is in `follows` (Davies's task 5 job). */
  ensureFollowing(target: Uuid): Promise<void>;
  pathsTo(user: Uuid, target: Uuid): Promise<PathRow[]>;
  /** An earlier intro with this friend and target reached `connected`. */
  connectedBefore(friend: Uuid, target: Uuid): Promise<boolean>;
  /** "Friend availability" query, across all users. */
  history(person: Uuid): Promise<History>;
  /** The person has a `users` row. */
  isUser(person: Uuid): Promise<boolean>;
  name(person: Uuid): Promise<string>;
  /** What the target did toward the friend on X; may read X and SocialCrawl, so only the top routes ask. */
  interactions?(friend: Uuid, target: Uuid): Promise<Interactions | null>;
}

export interface ProposedIntro {
  request_id: Uuid;
  user_id: Uuid;
  friend_id: Uuid | null;
  target_id: Uuid;
  score: number;
  reason: string;
  status: 'proposed';
  /** Tracked-link code for Stan sale attribution (intros.link_code, unique). */
  link_code: string;
  /**
   * The four factors at proposal time (intros.signals, jsonb). Fitting the point values to
   * outcomes needs what ranking saw then, not what the network looks like later.
   */
  signals: ScoredPath['breakdown'];
}

export interface IntroWriter {
  insertProposed(rows: ProposedIntro[]): Promise<void>;
}

export interface FindPathsInput {
  user_id: Uuid; // added by the tool layer, never by the model
  request_id: Uuid;
  target_ids: Uuid[];
  /** Per-target extra clause for the reason line, e.g. { [lena]: "Sam is going tonight" }. */
  context?: Record<Uuid, string>;
}

export interface FindPathsResult {
  paths: ScoredPath[];
  targets_without_path: Uuid[];
}

export async function findPaths(
  input: FindPathsInput,
  net: NetworkReader,
  intros: IntroWriter,
  opts: { now?: Date; perTarget?: number; interactionsTimeoutMs?: number; log?: (line: string) => void } = {},
): Promise<FindPathsResult> {
  const now = opts.now ?? new Date();
  const perTarget = opts.perTarget ?? 3;
  const firstName = (n: string) => safeFirstName(n);
  const historyCache = new Map<Uuid, Promise<History>>();
  const history = (id: Uuid) => {
    if (!historyCache.has(id)) historyCache.set(id, net.history(id));
    return historyCache.get(id)!;
  };

  const all: ScoredPath[] = [];
  const without: Uuid[] = [];
  const byTarget = new Map<Uuid, Candidate[]>();
  // input.user_id is users.id; people-side ids (targets, friends) compare against the person id.
  const self = (await net.personOf(input.user_id)) ?? input.user_id;

  for (const target of input.target_ids) {
    if (target === self || target === input.user_id) continue;
    await net.ensureFollowing(target);
    const targetName = firstName(await net.name(target));
    const ctx = input.context?.[target] ? safePhrase(input.context[target]) : undefined;
    const candidates: Candidate[] = [];

    for (const row of await net.pathsTo(input.user_id, target)) {
      if (row.friend_id === target || row.friend_id === self || row.friend_id === input.user_id) continue;
      candidates.push({
        kind: 'friend',
        friend_id: row.friend_id,
        target_id: target,
        user_friend: {
          i_follow: row.i_follow,
          follows_me: row.follows_me,
          dm_count: row.dm_count,
          last_dm_at: row.last_dm_at,
          met_count: row.met_count,
          last_met_at: row.last_met_at,
          email_count: row.email_count,
          last_email_at: row.last_email_at,
          in_contacts: row.in_contacts,
          friend_is_user: await net.isUser(row.friend_id),
        },
        friend_target: {
          connected_before: await net.connectedBefore(row.friend_id, target),
          target_follows_friend: row.target_follows_friend,
          friend_follows_target: row.friend_follows_target,
          friend_knows_target: row.friend_knows_target ?? null,
        },
        history: await history(row.friend_id),
        names: { friend: firstName(await net.name(row.friend_id)), target: targetName },
        context: ctx,
      });
    }

    if (await net.isUser(target)) {
      candidates.push({ kind: 'direct', target_id: target, history: await history(target), names: { target: targetName }, context: ctx });
    }

    byTarget.set(target, candidates);
  }

  await addInteractions(byTarget, net, now, opts);
  for (const [target, candidates] of byTarget) {
    const ranked = rankPaths(candidates, now).slice(0, perTarget);
    if (!ranked.length) without.push(target);
    all.push(...ranked);
  }

  all.sort((a, b) => b.score - a.score);
  if (all.length) {
    await intros.insertProposed(
      all.map((p) => ({
        request_id: input.request_id,
        user_id: input.user_id,
        friend_id: p.friend_id,
        target_id: p.target_id,
        score: p.score,
        reason: p.reason,
        status: 'proposed' as const,
        link_code: newLinkCode(),
        signals: p.breakdown,
      })),
    );
  }
  return { paths: all, targets_without_path: without };
}

/** Routes whose interactions are read per call: each read can cost a SocialCrawl credit. */
export const INTERACTION_READS = 3;

/**
 * Reads what each target did toward the friend for the top 3 friend routes across all targets, and
 * puts it on those candidates so ranking sees it. Fails open: a read that fails or takes longer than
 * the timeout is logged and leaves that route scored on follows alone.
 */
async function addInteractions(
  byTarget: Map<Uuid, Candidate[]>, net: NetworkReader, now: Date,
  opts: { interactionsTimeoutMs?: number; log?: (line: string) => void },
): Promise<void> {
  const read = net.interactions?.bind(net);
  if (!read) return;
  const log = opts.log ?? ((line: string) => console.warn(line));
  const friendRoutes = [...byTarget.values()].flat().filter((c) => c.kind === 'friend');
  const scored = rankPaths(friendRoutes, now);
  const top = scored.slice(0, INTERACTION_READS)
    .map((p) => friendRoutes.find((c) => c.kind === 'friend' && c.friend_id === p.friend_id && c.target_id === p.target_id)!);
  await Promise.all(top.map(async (c) => {
    if (c.kind !== 'friend') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => { log(`[find_paths] interactions read timed out for one route`); resolve(null); }, opts.interactionsTimeoutMs ?? 20_000);
    });
    try {
      c.friend_target.interactions = await Promise.race([read(c.friend_id, c.target_id), timeout]);
    } catch (e) {
      log(`[find_paths] interactions read failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      clearTimeout(timer);
    }
  }));
}
