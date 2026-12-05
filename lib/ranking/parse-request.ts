// Request parsing (issue #3, task 2): free text -> requests.goal.
//
// parseRequest() asks the LLM (any provider, injected) for JSON in the Goal shape, validates
// it, and falls back to parseRules() if the model's output is missing or invalid. parseRules()
// is a deterministic parser that handles the common shapes on its own, so tests and the demo
// don't depend on a model.

export type GoalKind = 'collab' | 'event' | 'sponsor' | 'intro' | 'sale';
export type Platform = 'instagram' | 'x' | 'tiktok' | 'linkedin';

export interface TargetCriteria {
  niche?: string[];
  city?: string;
  min_followers?: number;
  max_followers?: number;
  platform?: Platform;
  posted_within_days?: number;
}

export interface NamedTarget {
  name?: string;
  handle?: string;
  platform?: Platform;
  org?: string;
  role?: string;
}

/** Shape of requests.goal (jsonb). */
export interface Goal {
  kind: GoalKind;
  criteria?: TargetCriteria;
  named?: NamedTarget[];
  purpose: string;
  event_url?: string;
  offering_hint?: string;
  needs_clarification?: string;
}

const CITIES = ['toronto', 'montreal', 'vancouver', 'calgary', 'ottawa', 'new york', 'nyc', 'los angeles', 'la', 'london', 'chicago', 'miami', 'austin', 'san francisco', 'sf', 'seattle', 'boston', 'atlanta', 'denver', 'portland', 'washington'];
const CITY_NAME: Record<string, string> = { nyc: 'New York', la: 'Los Angeles', sf: 'San Francisco' };
const NICHES: Record<string, string[]> = {
  makeup: ['makeup', 'mua', 'glam'],
  beauty: ['beauty'],
  skincare: ['skincare', 'skin care'],
  fitness: ['fitness', 'gym', 'workout', 'pilates', 'yoga', 'run club', 'running'],
  food: ['food', 'chef', 'baking', 'recipe', 'restaurant'],
  fashion: ['fashion', 'style', 'stylist', 'thrift'],
  tech: ['tech', 'founder', 'startup', 'developer', 'ai'],
  music: ['music', 'producer', 'dj', 'singer', 'rapper'],
  travel: ['travel'],
  photography: ['photographer', 'photography', 'videographer'],
  comedy: ['comedy', 'comedian'],
  finance: ['finance', 'investing', 'money'],
};

const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

function num(s: string): number {
  const m = s.trim().toLowerCase().match(/^([\d.,]+)\s*(k|m)?$/);
  if (!m) return NaN;
  const n = parseFloat(m[1].replace(/,/g, ''));
  return Math.round(n * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1));
}

const EVENT_HOSTS = ['lu\\.ma', 'luma\\.com', 'partiful\\.com', 'eventbrite\\.[a-z.]+', 'meetup\\.com', 'posh\\.vip', 'dice\\.fm', 'ra\\.co'];
const EVENT_URL = new RegExp(`(?:https?:\\/\\/)?(?:www\\.)?(?:${EVENT_HOSTS.join('|')})\\/\\S+`, 'i');

export function parseRules(text: string): Goal {
  const t = text.trim();
  const lower = t.toLowerCase();
  const goal: Goal = { kind: 'intro', purpose: t };

  // Only event-platform links are events. A store, product or profile link is not.
  const eventUrl = t.match(EVENT_URL);
  if (eventUrl) goal.event_url = eventUrl[0].replace(/[).,!?]+$/, '');
  const eventWords = /\b(tonight|event|party|meetup|conference|going to (this|the|a)\b)/.test(lower);

  // Kind
  if (goal.event_url || eventWords) goal.kind = 'event';
  else if (/\b(sponsor|sponsorship|brand deal|partnerships?|in front of)\b/.test(lower)) goal.kind = 'sponsor';
  else if (/\b(collab|collaborat|co-host|cohost|feature|duet)\b/.test(lower)) goal.kind = 'collab';
  else if (/\b(sell|promote|launch|customers|buyers)\b/.test(lower)) goal.kind = 'sale';

  // Criteria
  const c: TargetCriteria = {};
  for (const city of CITIES) {
    if (new RegExp(`\\b${city}\\b`).test(lower)) { c.city = CITY_NAME[city] ?? title(city); break; }
  }
  const niche = Object.entries(NICHES).filter(([, words]) => words.some((w) => new RegExp(`\\b${w}s?\\b`).test(lower))).map(([k]) => k);
  if (niche.length) c.niche = niche;
  const range = lower.match(/([\d.,]+\s*[km]?)\s*(?:to|-|–|and)\s*([\d.,]+\s*[km]?)\s*(?:followers|follower|subs)?/);
  if (range && /follower|[km]\b/.test(range[0])) {
    const lo = num(range[1].replace(/\s/g, '')), hi = num(range[2].replace(/\s/g, ''));
    // "20 to 100K": the unit on the second number applies to both.
    const unit = range[2].trim().slice(-1);
    const lo2 = /\d$/.test(range[1].trim()) && /[km]/.test(unit) ? num(range[1].replace(/\s/g, '') + unit) : lo;
    if (Number.isFinite(lo2) && Number.isFinite(hi)) { c.min_followers = lo2; c.max_followers = hi; }
  } else {
    // A k/m suffix stands in for the word "followers": "50k+", "under 30k".
    // The suffix must end the number ("5 more months" and "2 kids" are not follower counts).
    const COUNT = '([\\d.,]+\\s*[km](?![a-z])|[\\d.,]+\\s*(?=followers?\\b))';
    const over =
      lower.match(new RegExp(`(?:over|more than|at least|above)\\s*${COUNT}`)) ??
      lower.match(new RegExp(`\\+\\s*${COUNT}`)) ??
      lower.match(new RegExp(`${COUNT}\\s*\\+`)) ??
      lower.match(new RegExp(`${COUNT}\\s*(?:followers?\\s*)?(?:is the |as the |at )?(?:min|minimum)\\b`));
    if (over) c.min_followers = num(over[1].replace(/\s/g, ''));
    const under =
      lower.match(new RegExp(`(?:under|less than|below|max of|at most)\\s*${COUNT}`)) ??
      lower.match(new RegExp(`${COUNT}\\s*(?:followers?\\s*)?(?:is the |as the |at )?(?:max|maximum)\\b`));
    if (under) c.max_followers = num(under[1].replace(/\s/g, ''));
  }
  if (/\b(instagram|insta|ig)\b/.test(lower)) c.platform = 'instagram';
  else if (/\b(tiktok|tik tok)\b/.test(lower)) c.platform = 'tiktok';
  else if (/\b(twitter|on x)\b/.test(lower)) c.platform = 'x';
  else if (/\blinkedin\b/.test(lower)) c.platform = 'linkedin';
  if (/\bactive\b|posted recently|posts? (a lot|often)/.test(lower)) c.posted_within_days = 30;
  if (Object.keys(c).length) goal.criteria = c;

  // Named targets: @handles, and "X's <role> team" / "<role> at X"
  const named: NamedTarget[] = [];
  for (const m of t.matchAll(/@([A-Za-z0-9._]{2,30})/g)) {
    named.push({ handle: m[1].toLowerCase().replace(/\.$/, ''), platform: c.platform });
  }
  const orgRole = t.match(/\b([A-Z][\w&.-]*(?:\s[A-Z][\w&.-]*)*)'s\s+([a-z][\w\s-]*?)\s+(?:team|lead|people|person)\b/)
    ?? null;
  // Company after "at", any case: one word, plus following capitalised words ("Morgan Stanley").
  const roleAt = t.match(/\b(?:the\s+)?((?:[a-z][\w\s-]*?)?(?:lead|manager|head|director|founder|recruiter|partnerships)[\w\s-]*?)\s+at\s+([A-Za-z][\w&-]*(?:\.[a-z]{2,})?(?:\s[A-Z][\w&-]*)*)/i);
  if (orgRole) named.push({ org: orgRole[1], role: orgRole[2].trim() });
  else if (roleAt) {
    // Drop lead-in words: "who do I know that knows the head of X" -> "head of X".
    const role = roleAt[1].trim().split(/\s+/);
    while (role.length > 1 && /^(who|do|i|know|knows|that|the|a|an|someone|anyone|is|meet|reach|connect|me|with|introduce|intro|to|get|find|need|want|talk|in|front|of|can|you|please)$/i.test(role[0])) role.shift();
    const org = roleAt[2] === roleAt[2].toLowerCase() ? roleAt[2][0].toUpperCase() + roleAt[2].slice(1) : roleAt[2];
    named.push({ org, role: role.join(' ').toLowerCase() });
  }
  const meet = t.match(/\b(?:meet|intro(?:duced)? to|introduce me to|connect me with|connect with)\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)+)/);
  if (meet && !named.some((n) => n.org && meet[1].includes(n.org))) named.push({ name: meet[1] });
  if (named.length) goal.named = named;

  // Offering hint: "for my <thing>", "around my <thing>"
  const off = t.match(/\b(?:for|around|promote|sell|with|feature|launch|share)\s+my\s+([\w\s'-]{3,40}?)(?:[.,!?]|$|\s(?:to|and|in|at|https?:\/\/)\b|\s+https?:\/\/)/i);
  if (off) goal.offering_hint = off[1].trim();

  // Ask only when nothing says who to reach: no niche, person, city, or offer to build around.
  if (goal.kind !== 'event' && !goal.criteria?.niche && !goal.named?.length && !goal.criteria?.city && !goal.offering_hint) {
    goal.needs_clarification = 'Who are you trying to reach? A type of creator, a named person, or a role at a company?';
  }
  return goal;
}

const KINDS: GoalKind[] = ['collab', 'event', 'sponsor', 'intro', 'sale'];
const PLATFORMS: Platform[] = ['instagram', 'x', 'tiktok', 'linkedin'];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const optStr = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() !== '');
const optCount = (v: unknown) => v === undefined || v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0);
const optPlatform = (v: unknown) => v === undefined || v === null || PLATFORMS.includes(v as Platform);
const onlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));

/** Returns the goal if `x` is a valid Goal, field by field, otherwise null. */
export function validateGoal(x: unknown): Goal | null {
  if (!isObj(x)) return null;
  const g = x;
  if (!KINDS.includes(g.kind as GoalKind) || typeof g.purpose !== 'string' || !g.purpose.trim()) return null;
  if (!optStr(g.event_url) || !optStr(g.offering_hint) || !optStr(g.needs_clarification)) return null;

  if (g.criteria !== undefined && g.criteria !== null) {
    const c = g.criteria;
    if (!isObj(c) || !onlyKeys(c, ['niche', 'city', 'min_followers', 'max_followers', 'platform', 'posted_within_days'])) return null;
    if (c.niche !== undefined && c.niche !== null && !(Array.isArray(c.niche) && c.niche.every((n) => typeof n === 'string' && n.trim()))) return null;
    if (!optStr(c.city) || !optCount(c.min_followers) || !optCount(c.max_followers) || !optCount(c.posted_within_days) || !optPlatform(c.platform)) return null;
    if (typeof c.min_followers === 'number' && typeof c.max_followers === 'number' && c.min_followers > c.max_followers) return null;
  }

  if (g.named !== undefined && g.named !== null) {
    if (!Array.isArray(g.named)) return null;
    for (const n of g.named) {
      if (!isObj(n) || !onlyKeys(n, ['name', 'handle', 'platform', 'org', 'role'])) return null;
      if (!optStr(n.name) || !optStr(n.handle) || !optStr(n.org) || !optStr(n.role) || !optPlatform(n.platform)) return null;
      if (!n.name && !n.handle && !n.org && !n.role) return null;
    }
  }
  return g as unknown as Goal;
}

export const PARSE_PROMPT = `Turn a StanOS user's text into JSON for requests.goal. Output only JSON with these fields:
kind: "collab" | "event" | "sponsor" | "intro" | "sale"
criteria (optional): { niche: string[], city, min_followers, max_followers, platform: "instagram"|"x"|"tiktok"|"linkedin", posted_within_days }
named (optional): [{ name, handle, platform, org, role }] for specific people, handles, or roles at a company
purpose: one short sentence of what the user wants from the intro
event_url (optional), offering_hint (optional: the product or offer the user mentioned)
needs_clarification (optional): one question, only if the target can't be worked out at all.
Follower counts are integers (20K -> 20000). Do not invent people or numbers the text doesn't give.`;

/** Any LLM: takes a system prompt and the user's text, returns the raw completion. */
export type Complete = (system: string, user: string) => Promise<string>;

export async function parseRequest(text: string, complete?: Complete): Promise<{ goal: Goal; via: 'llm' | 'rules' }> {
  if (complete) {
    try {
      const raw = await complete(PARSE_PROMPT, text);
      const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
      const g = validateGoal(JSON.parse(json));
      if (g) return { goal: g, via: 'llm' };
    } catch {
      // fall through to rules
    }
  }
  return { goal: parseRules(text), via: 'rules' };
}
