# Ranking eval

Does ranking pick the friend you would actually ask? Until there are real yes/no outcomes, the
stand-in is human labels: for each target, you mark every candidate friend as **ask**, **maybe**
or **no**, and each ranking variant is scored against those labels.

## Steps

Run every command from the repo root. Keep real data in `eval/ranking/data/` (gitignored):
it's your private network. Create it first:

```
mkdir -p eval/ranking/data
```

1. **Your connections.** Request your Instagram export (Settings → Accounts Center → Your
   information and permissions → Download your information → JSON), unzip it, then:
   `node eval/ranking/instagram-export.ts <export dir> eval/ranking/data/connections.json`
2. **Targets.** `cp eval/ranking/targets.example.json eval/ranking/data/targets.json` and fill in
   10–15 real targets: who each one follows among your connections, and which of your
   connections follow them (from their profile). Davies's following-list scrape replaces this
   step later. `friend_following` (how many accounts each friend follows) feeds the
   `follow_discount` variant.
3. **Candidates.** `node eval/ranking/build-candidates.ts eval/ranking/data/connections.json eval/ranking/data/targets.json eval/ranking/data/candidates.json`
4. **Label.** Open `eval/ranking/label.html` in a browser, enter your name, load
   `eval/ranking/data/candidates.json`, mark every friend, and download `labels.json` into
   `eval/ranking/data/`. Scores are hidden so they can't sway you. Download only unlocks once
   every friend is labelled. Progress is saved per file and per name, and you choose whether to
   resume it. Rohan and Davies can label their own networks the same way.
5. **Compare.** `node eval/ranking/run.ts eval/ranking/data/labels.json [eval/ranking/data/labels-rohan.json ...]`
   The runner rejects a labels file that isn't complete or has an invalid label.

## What it reports

| Metric | Meaning |
| --- | --- |
| top1=ask | Share of targets where the top suggestion is someone you'd ask |
| top1 ok | Top suggestion is "ask" or "maybe" |
| NDCG@3 | How well the top three match your order (1.0 is perfect), over targets with at least one non-"no" friend |
| ask recall | Share of "ask" friends suggested at all (score above 0), averaged over targets that have an "ask" friend |
| top1=no | Top suggestion is someone you would not ask: the costly mistake |
| ΔNDCG | Paired difference from baseline, with a bootstrap 90% interval. If the interval crosses 0, the labels don't separate the two. |

## Variants

| Variant | Change from the doc's table |
| --- | --- |
| `baseline` | None: exactly `lib/ranking/rank.ts` |
| `engagement` | Comments and likes count as a user→friend signal, up to 2 |
| `contacts` | Being in your phone contacts is worth 2 (the doc table gives contacts-only friends 0) |
| `follow_discount` | A follow counts less when the follower follows thousands of accounts |
| `combined` | All three |

`follow_discount` needs each person's following count, which `people` doesn't store yet. If it
wins, the data model needs a `following_count` column.
