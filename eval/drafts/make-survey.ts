// Build survey.html: a pass-the-laptop survey for the A/B test of draft wordings.
// Each respondent sees one wording (A or B, at random) per item and answers as the recipient.
//
// Usage: node eval/drafts/make-survey.ts   -> writes eval/drafts/survey.html

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AB } from './variants.ts';
import type { DraftContext } from '../../lib/ranking/drafts.ts';

const base: DraftContext = {
  user: 'Luke', friend: 'Priya', target: 'Jess', tie: 'mutual_follow',
  reason: '', purpose: 'co-hosting a workshop', offer: { title: 'the Brand Deals Workshop' },
  user_blurb: 'Toronto creator, 40K on Instagram',
};

export const ITEMS = [
  { id: 'friend-mutual-offer', role: 'You are Priya. You follow Jess and Jess follows you back. You know Luke a little.', kind: 'askFriend' as const, c: base },
  { id: 'friend-weak-tie', role: 'You are Priya. You follow Jess, but Jess does not follow you back.', kind: 'askFriend' as const, c: { ...base, tie: 'friend_follows_target' as const, offer: undefined } },
  // Only what the scenario establishes: a mutual follow, not friendship.
  { id: 'target-via-friend', role: 'You are Jess, a Toronto makeup creator. You and Priya follow each other on Instagram.', kind: 'askTarget' as const, c: base },
  { id: 'target-direct', role: 'You are Jess. You have never met Luke.', kind: 'askTarget' as const, c: { ...base, friend: undefined, tie: undefined } },
].map((it) => ({ id: it.id, role: it.role, kind: it.kind, A: AB[it.kind].A(it.c), B: AB[it.kind].B(it.c) }));

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>StanOS Text Survey</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0c0c10);--ink:light-dark(#111216,#f1f1f4);--mute:light-dark(#62656e,#9a9ca6);--line:light-dark(#e4e5ea,#26272e);--blue:#0a84ff;--gray:light-dark(#e9e9eb,#2a2a30)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.5 system-ui,sans-serif}
main{max-width:560px;margin:0 auto;padding:24px 16px 60px}h1{font-size:26px;margin:0 0 6px}p{margin:6px 0}.mute{color:var(--mute);font-size:15px}
.role{font-weight:600;margin-top:18px}.bubble{background:var(--gray);border-radius:18px 18px 18px 5px;padding:10px 14px;margin:12px 0}
fieldset{border:0;padding:0;margin:14px 0}legend{font-weight:600;margin-bottom:6px}
.opts{display:flex;gap:8px;flex-wrap:wrap}.opts label{border:1px solid var(--line);border-radius:10px;padding:8px 14px;min-height:44px;display:flex;align-items:center;gap:6px;cursor:pointer}
textarea{width:100%;font:inherit;font-size:16px;border:1px solid var(--line);border-radius:10px;padding:8px;background:var(--bg);color:var(--ink)}
button{font:inherit;min-height:44px;padding:0 18px;border-radius:22px;border:1px solid var(--blue);background:var(--blue);color:#fff;cursor:pointer;margin-top:10px}
button.sec{background:var(--bg);color:var(--ink);border-color:var(--line)}#out{font:12px/1.4 ui-monospace,monospace;margin-top:8px}
.warn{color:#b3261e;font-weight:600}
</style></head><body><main>
<h1>Would you say yes?</h1>
<p class="mute">You'll see ${ITEMS.length} short texts. Imagine you got each one. Answer honestly; there are no right answers.</p>
<div id="q"></div>
<p class="mute" id="count"></p>
<p class="warn" id="warn" hidden></p>
<details id="results"><summary>Results (for the StanOS team)</summary><button class="sec" id="copy">Copy results</button> <span class="mute" id="copied" aria-live="polite"></span>
<textarea id="out" rows="4" readonly aria-label="Results as JSON: select and copy if the button doesn't work"></textarea></details>
<script>
{
const ITEMS = ${JSON.stringify(ITEMS)};
const KEY = 'stanos-survey-v1';
let all = [], saved = true;
const warn = (msg) => { const w = document.getElementById('warn'); w.textContent = msg; w.hidden = false; document.getElementById('results').open = true; };
try { all = JSON.parse(localStorage.getItem(KEY) || '[]'); if (!Array.isArray(all)) throw new Error('bad data'); }
catch { all = []; saved = false; warn("Earlier answers on this device couldn't be read, and new ones may not save. Copy the results after each person."); }
let i = 0, pick = [], answers = [];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function start() { i = 0; answers = []; pick = ITEMS.map(() => (Math.random() < 0.5 ? 'A' : 'B')); show(); }
function show() {
  const q = document.getElementById('q');
  document.getElementById('count').textContent = saved
    ? all.length + ' response(s) saved on this device'
    : all.length + ' response(s) in this tab only, NOT saved: copy them before closing';
  document.getElementById('out').value = JSON.stringify(all);
  if (i >= ITEMS.length) { q.innerHTML = '<p class="role">Thanks! Hand it to the next person.</p><button id="again">Start next person</button>'; document.getElementById('again').onclick = start; return; }
  const it = ITEMS[i], text = it[pick[i]];
  q.innerHTML = '<p class="role">' + (i + 1) + ' of ' + ITEMS.length + '. ' + esc(it.role) + '</p><p class="mute">You get this text from StanOS:</p><div class="bubble">' + esc(text) + '</div>' +
    '<fieldset><legend>Would you reply YES?</legend><div class="opts">' + ['yes','maybe','no'].map((v) => '<label><input type="radio" name="yes" value="' + v + '">' + v + '</label>').join('') + '</div></fieldset>' +
    '<fieldset><legend>Is it clear what you are being asked?</legend><div class="opts">' + ['yes','no'].map((v) => '<label><input type="radio" name="clear" value="' + v + '">' + v + '</label>').join('') + '</div></fieldset>' +
    '<fieldset><legend>Does anything feel off, pushy or creepy? (optional)</legend><textarea id="off" rows="2"></textarea></fieldset><button id="next">Next</button>';
  document.getElementById('next').onclick = () => {
    const yes = q.querySelector('input[name=yes]:checked'), clear = q.querySelector('input[name=clear]:checked');
    if (!yes || !clear) { alertBox(); return; }
    answers.push({ item: it.id, variant: pick[i], yes: yes.value, clear: clear.value, off: document.getElementById('off').value.trim() });
    i++;
    if (i >= ITEMS.length) {
      all.push({ at: new Date().toISOString(), answers });
      try { localStorage.setItem(KEY, JSON.stringify(all)); }
      catch { saved = false; warn("This response couldn't be saved on this device. Copy the results below now."); }
    }
    show();
  };
}
function alertBox() { const p = document.createElement('p'); p.className = 'mute'; p.textContent = 'Pick an answer for both questions.'; document.getElementById('q').appendChild(p); }
document.getElementById('out').addEventListener('focus', (e) => e.target.select());
document.getElementById('copy').onclick = async () => {
  const status = document.getElementById('copied'), box = document.getElementById('out');
  try { await navigator.clipboard.writeText(JSON.stringify(all)); status.textContent = 'Copied.'; }
  catch { box.focus(); box.select(); status.textContent = "Couldn't copy automatically. The text below is selected: press Ctrl+C or Cmd+C."; }
};
start();
}
</script></main></body></html>
`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = fileURLToPath(new URL('./survey.html', import.meta.url));
  writeFileSync(out, html);
  console.log(`wrote ${out} (${ITEMS.length} items, A/B per respondent)`);
}
