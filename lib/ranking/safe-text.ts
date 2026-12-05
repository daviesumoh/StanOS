// Names and short phrases from other people (profiles, guest lists, scrapes) end up inside our
// texts and reason lines. They are data, never formatting or instructions: one line, no control
// characters, no markup, short.

const MAX_NAME = 32;
const MAX_PHRASE = 80;

// Control characters, zero-width characters, line/paragraph separators, bidi overrides, BOM.
// Built from a string so the escapes stay escapes in the source file.
const INVISIBLE = new RegExp(
  '[' + ['\\u0000-\\u001f', '\\u007f-\\u009f', '\\u200b-\\u200f', '\\u2028-\\u202e', '\\u2066-\\u2069', '\\ufeff'].join('') + ']',
  'g',
);
const MARKUP = /[<>`{}[\]|\\]/g;

function clean(s: string, max: number): string {
  const flat = s.normalize('NFKC').replace(INVISIBLE, ' ').replace(MARKUP, '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).trim();
}

/** A person's display name for a text: first word only, cleaned and capped. */
export function safeFirstName(name: string | null | undefined, fallback = 'Someone'): string {
  const c = clean(name ?? '', MAX_NAME);
  const first = c.split(' ')[0] ?? '';
  return first && /[\p{L}\p{N}]/u.test(first) ? first : fallback;
}

/** A short free-text phrase (an offer title, a purpose, a context clause). */
export function safePhrase(s: string | null | undefined, max = MAX_PHRASE): string {
  return clean(s ?? '', max);
}
