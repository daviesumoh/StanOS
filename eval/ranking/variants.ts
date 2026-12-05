// Ranking variants to compare against the doc's point table on labelled data.
//
// Every variant scores the same candidate signals. `baseline` is exactly lib/ranking/rank.ts;
// the others each change one thing, so a difference in the metrics points at that change.

import { availability, friendTargetTie, userFriendTie, yesRate } from '../../lib/ranking/rank.ts';
import type { FriendTargetSignals, History, UserFriendSignals } from '../../lib/ranking/rank.ts';

/** One friend -> target candidate, with the extra signals the variants need. */
export interface EvalCandidate {
  friend_id: string;
  friend_name: string;
  user_friend: UserFriendSignals;
  friend_target: FriendTargetSignals;
  history: History;
  // Extra signals (not in the doc's table). Missing values mean "unknown" and change nothing.
  comment_count?: number; // the user's comments on the friend's posts
  like_count?: number;
  in_contacts?: boolean; // the friend is in the user's phone contacts
  friend_following?: number; // how many accounts the friend follows
  target_following?: number; // how many accounts the target follows
}

export type Scorer = (c: EvalCandidate, now: Date) => number;

const base = (uf: number, ft: number, c: EvalCandidate, now: Date) =>
  uf * ft * availability(c.history, now) * yesRate(c.history);

/** Comments and likes as a user -> friend signal, below a recent DM. */
export function engagementPoints(c: EvalCandidate): number {
  const comments = c.comment_count ?? 0;
  const likes = c.like_count ?? 0;
  if (comments >= 5 || likes >= 25) return 2;
  if (comments >= 1 || likes >= 5) return 1;
  return 0;
}

/**
 * How much one follow says, given how many accounts the follower follows. Following 300
 * people is a choice; following 5,000 is closer to noise.
 */
export function followWeight(followingCount: number | undefined): number {
  if (followingCount === undefined) return 1;
  if (followingCount <= 800) return 1;
  if (followingCount <= 2500) return 0.6;
  return 0.3;
}

function discountedFriendTarget(c: EvalCandidate): number {
  const s = c.friend_target;
  if (s.connected_before) return 4;
  const tf = s.target_follows_friend ? followWeight(c.target_following) : 0; // target chose to follow the friend
  const ff = s.friend_follows_target ? followWeight(c.friend_following) : 0;
  if (tf && ff) return 3 * Math.min(1, (tf + ff) / 2 + 0.2);
  if (tf) return 2 * tf;
  if (ff) return 1 * ff;
  return 0;
}

export const VARIANTS: Record<string, { about: string; score: Scorer }> = {
  baseline: {
    about: "Doc's point table (lib/ranking/rank.ts)",
    score: (c, now) => base(userFriendTie(c.user_friend, now), friendTargetTie(c.friend_target), c, now),
  },
  engagement: {
    about: 'Comments and likes count as a user→friend signal (up to 2, below a recent DM)',
    score: (c, now) => {
      const uf = userFriendTie(c.user_friend, now);
      const bonus = c.user_friend.friend_is_user ? 1 : 0;
      return base(Math.max(uf, engagementPoints(c) + bonus), friendTargetTie(c.friend_target), c, now);
    },
  },
  contacts: {
    about: 'Being in your phone contacts is worth 2, like a mutual follow',
    score: (c, now) => {
      const uf = userFriendTie(c.user_friend, now);
      const bonus = c.user_friend.friend_is_user ? 1 : 0;
      return base(Math.max(uf, c.in_contacts ? 2 + bonus : 0), friendTargetTie(c.friend_target), c, now);
    },
  },
  follow_discount: {
    about: 'A follow counts less when the follower follows thousands of accounts',
    score: (c, now) => base(userFriendTie(c.user_friend, now), discountedFriendTarget(c), c, now),
  },
  combined: {
    about: 'engagement + contacts + follow_discount',
    score: (c, now) => {
      const uf = userFriendTie(c.user_friend, now);
      const bonus = c.user_friend.friend_is_user ? 1 : 0;
      const extra = Math.max(engagementPoints(c), c.in_contacts ? 2 : 0);
      return base(Math.max(uf, extra > 0 ? extra + bonus : 0), discountedFriendTarget(c), c, now);
    },
  },
};
