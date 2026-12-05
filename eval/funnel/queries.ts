// Load the named queries in funnel.sql. `:since` becomes $1.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function loadQueries(path = fileURLToPath(new URL('./funnel.sql', import.meta.url))): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of readFileSync(path, 'utf8').split(/^-- name: /m).slice(1)) {
    const name = part.slice(0, part.indexOf('\n')).trim();
    out[name] = part.slice(part.indexOf('\n') + 1).replace(/:since/g, '$1').trim();
  }
  return out;
}
