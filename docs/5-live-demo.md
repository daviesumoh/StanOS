# 5. Live demo over iMessage

Luke texts StanOS "I want to meet @davies.stanos about a collab". StanOS proposes Rohan, Luke reviews and sends the ask, Rohan says yes, Davies says yes, and StanOS opens a group with all three. Only the three of us are ever texted.

## Deploy (Railway or Render)

With `STANOS_STORE=postgres` and `DATABASE_URL`, users, chats, messages, intros, jobs and the network are saved in Postgres; without them, in files (`store.json`). Either way the network is held in memory, so run **one long-lived instance**:
- No serverless: Vercel, Cloudflare Workers and Pages lose state between requests.
- No autoscaling past one instance.
- Not a plan that sleeps when idle, such as Render's free tier: state is lost, and Linq's webhook hits a cold start.

| Setting | Value |
| --- | --- |
| Build | `npm ci && npm run build` |
| Start | `npm start` |
| Webhook URL for Linq | `https://<host>/api/linq/webhook` |

Environment:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Postgres connection string. Used only with `STANOS_STORE=postgres`. |
| `STANOS_STORE` | `postgres` to keep the store, network, cache and feedback in `DATABASE_URL`; unset for files. |
| `LINQ_API_KEY` | from `linq tokens show` |
| `LINQ_WEBHOOK_SECRET` | the webhook subscription's `whsec_…` |
| `STANOS_DEMO_TEAM` | `luke=<handle>,rohan=<handle>,davies=<handle>`; optional `luke_ig=…`, `rohan_ig=…`, `davies_ig=…` |
| `STANOS_SEARCH` | `hybrid` (falls back to keywords if the model can't load) |
| `STANOS_MODEL` | `openai:anthropic/claude-sonnet-5.5` |
| `OPENAI_BASE_URL` | `https://openrouter.ai/api/v1` |
| `OPENAI_API_KEY` | OpenRouter API key; keep it in Railway variables or `.env.local` |
| `STANOS_REASONING_EFFORT` | `medium` |

- A handle is a phone number or the Apple ID email someone's iMessage sends from.
- `STANOS_DEMO_TEAM` builds the team network in memory (`lib/demo/team.ts`), with no file to deploy.
- With `STANOS_DEMO_TEAM` set, StanOS will not text a seed number that never wrote in. Anyone who texts the number is opted in and gets a reply, starting with sign-up. `STANOS_SEND_ONLY_TO` overrides the team list for those cold sends. A group still requires every recipient to be on that list or already opted in.
- **Saved data:** with `STANOS_STORE=postgres` and `DATABASE_URL`, everything is in Postgres: conversations (`getStore()`), the network, the cache and feedback (`docs/4-ingestion.md`, "The live network on Postgres"). Otherwise conversations (`store.json`), the cache (`cache.json`: Apify lists 7 days, Gmail headers 60 days, event pages 1 hour) and runtime network writes (`network-overlay.json`: sign-up scrapes, Google sync, event guests) live in `STANOS_DATA_DIR`, default `./data`. Mount a Railway volume and set `STANOS_DATA_DIR` to it, so a redeploy doesn't lose users or pay Apify again. Without a volume, a redeploy starts fresh.

## Test it locally

1. `npm run dev`
2. Text the agent without a phone: `npm run text -- +16475550100 hi`
3. Sign up that same sender: `npm run text -- +16475550100 "@name @name"`
4. The next text from that sender reaches the agent. A real iMessage can hit this machine instead: leave `npm run dev` running and, in another terminal, `npm run linq:local`. Localhost accepts the forwarded webhook. The production subscription still receives the same event.

## Run it

1. Each of us signs up by text. `STANOS_DEMO_TEAM` already gives StanOS our names, so it starts at the email:
   - Text anything, such as `hi`. StanOS asks "What's your email?"
   - Reply with an email. StanOS asks which accounts you use, each with its app.
   - Reply `ig @yourname x @yourname`. StanOS says "Got it: Instagram @…, X @…. On it." Once your following lists are scraped, it says "You're set up."
   - Over text, StanOS never asks for a password: `web login` sets one for the web app.
2. Luke: `I want to meet @davies.stanos about a collab` → YES → (optionally edit) → SEND.
3. Rohan: `yes`.
4. Davies: `yes`. The group opens.

To rehearse again, delete `store.json` in `STANOS_DATA_DIR` and restart. That clears conversations but keeps the cache and the network.

Check: on an iPhone, Settings → Messages → Send & Receive → "Start New Conversations From" decides whether you text from your number or your email. It has to match your handle in `STANOS_DEMO_TEAM`.

Offline version of the same flow: `tests/demo-team.test.ts` and `tests/demo-team-env.test.ts`.
