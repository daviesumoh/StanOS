// Alternative wordings to A/B against the current templates (lib/ranking/drafts.ts) with real
// people. Variant B is warmer and shorter: it leads with the person, frames the ask as a quick
// favour, and puts the observed tie in the middle. Both must pass lint.ts.

import { askFriend, askTarget } from '../../lib/ranking/drafts.ts';
import type { DraftContext, Tie } from '../../lib/ranking/drafts.ts';

function tieB(tie: Tie, t: string): string {
  switch (tie) {
    case 'connected_before': return `since you've introduced people to ${t} before`;
    case 'mutual_follow': return `since you and ${t} follow each other`;
    case 'target_follows_friend': return `since ${t} follows you`;
    case 'friend_follows_target': return `if you know ${t} well enough`;
  }
}

export function askFriendB(c: DraftContext): string {
  if (!c.friend || !c.tie) throw new Error('askFriendB needs friend and tie');
  const offer = c.offer ? ` (around ${c.offer.title})` : '';
  return `Hey ${c.friend}! Quick favour: ${c.user} is hoping to meet ${c.target} about ${c.purpose}${offer}. Would you introduce them, ${tieB(c.tie, c.target)}? YES or NO.`;
}

export function askTargetB(c: DraftContext): string {
  const who = c.user_blurb ? `${c.user} (${c.user_blurb})` : c.user;
  const offer = c.offer ? `, around ${c.offer.title}` : '';
  const lead = c.friend ? `${c.friend} thinks you and ${who} should talk` : `${who} would love to talk with you`;
  return `Hi ${c.target}, ${lead} about ${c.purpose}${offer}. Up for a group chat? YES or NO.`;
}

export const AB = {
  askFriend: { A: askFriend, B: askFriendB },
  askTarget: { A: askTarget, B: askTargetB },
} as const;
