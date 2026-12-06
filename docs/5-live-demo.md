# 5. Live demo over iMessage

Luke texts StanOS "I want to meet @davies.stanos about a collab". StanOS proposes Rohan, Luke reviews and sends the ask, Rohan says yes, Davies says yes, and StanOS opens a group with all three. Only the three of us are ever texted.

## Deploy (Railway)

`railway.json` is the production shape: one replica, a volume required at `/data`, health check on `/api/health`, and `npm start`. Set `STANOS_DATA_DIR=/data` yourself. The mount does not set that variable. Set `STANOS_PUBLIC_URL` to the HTTPS origin people open, with no path.

With `STANOS_STORE=postgres` and `DATABASE_URL`, users, chats, messages, intros, jobs, and the network are saved in Postgres. Without them, conversations live in files under `STANOS_DATA_DIR`. Either way the network is held in memory, so run **one long-lived instance**:

- A serverless host drops that memory between requests. `vercel.json` in this repo only declares the jobs cron.
- No autoscaling past one instance.
- Not a plan that sleeps when idle: Linq's webhook then hits a cold start, and file-backed state is gone if the disk was ephemeral.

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
3. Sign up that same sender in order: a name, an email, then handles with the app (`ig @name`, `x @name`) or `SKIP`. A bare `@name @name` is not the sign-up step. A password is not part of it. "web login" sets one later.
4. The next text from that sender reaches the agent. A real iMessage can hit this machine instead: leave `npm run dev` running and, in another terminal, `npm run linq:local`. Localhost accepts the forwarded webhook. The production subscription still receives the same event.

## Run it

1. Each of us texts the StanOS number once. A new sender is asked for a name, an email, then handles (`ig @name`, `x @name`) or SKIP. A greeting also offers the web sign-up. Finishing handles gets "Got it: … On it." Skipping gets "You're set. Text me who you want to meet." A phone already in `STANOS_DEMO_TEAM` is adopted as that person instead of a stranger record.
2. Luke: `I want to meet @davies.stanos about a collab` → YES → (optionally edit) → SEND.
3. Rohan: `yes`.
4. Davies: `yes`. The group opens.

To rehearse again, delete `store.json` in `STANOS_DATA_DIR` and restart. That clears conversations but keeps the cache and the network.

Check: on an iPhone, Settings → Messages → Send & Receive → "Start New Conversations From" decides whether you text from your number or your email. It has to match your handle in `STANOS_DEMO_TEAM`.

Offline version of the same flow: `tests/demo-team.test.ts` and `tests/demo-team-env.test.ts`.
