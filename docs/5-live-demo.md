# 5. Live demo over iMessage

Luke texts StanOS "I want to meet @davies.stanos about a collab". StanOS proposes Rohan, Luke reviews and sends the ask, Rohan says yes, Davies says yes, and StanOS opens a group with all three. Only the three of us are ever texted.

## Deploy (Railway or Render)

The store is in memory until it moves to Postgres, so run **one long-lived instance**:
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
| `LINQ_API_KEY` | from `linq tokens show` |
| `LINQ_WEBHOOK_SECRET` | the webhook subscription's `whsec_…` |
| `STANOS_DEMO_TEAM` | `luke=<handle>,rohan=<handle>,davies=<handle>`; optional `luke_ig=…`, `rohan_ig=…`, `davies_ig=…` |
| `STANOS_SEARCH` | `hybrid` (falls back to keywords if the model can't load) |

- A handle is a phone number or the Apple ID email someone's iMessage sends from.
- `STANOS_DEMO_TEAM` builds the team network in memory (`lib/demo/team.ts`), with no file to deploy.
- With `STANOS_DEMO_TEAM` set, StanOS only texts those three handles. `STANOS_SEND_ONLY_TO` overrides the list.
- `data/store.json` holds the conversation state. A redeploy starts it fresh, which is fine for a demo.

## Run it

1. Each of us texts the StanOS number once and replies with an Instagram and an X handle. Onboarding then says "You're set up."
2. Luke: `I want to meet @davies.stanos about a collab` → YES → (optionally edit) → SEND.
3. Rohan: `yes`.
4. Davies: `yes`. The group opens.

To rehearse again, redeploy or restart, which clears the in-memory store.

Check: on an iPhone, Settings → Messages → Send & Receive → "Start New Conversations From" decides whether you text from your number or your email. It has to match your handle in `STANOS_DEMO_TEAM`.

Offline version of the same flow: `tests/demo-team.test.ts` and `tests/demo-team-env.test.ts`.
