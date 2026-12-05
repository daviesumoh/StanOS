import assert from "node:assert/strict"
import { test } from "node:test"
import { discoverFeeds, feedFor, lastPostedAt, parseFeed, postedWithin } from "./rss.ts"

const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
<title><![CDATA[Test Letters]]></title><link>https://test.substack.com</link>
<item><title><![CDATA[Skincare &amp; budgets]]></title><link>https://test.substack.com/p/one</link>
<pubDate>Mon, 30 Nov 2026 14:00:00 GMT</pubDate><dc:creator>Tess Writer</dc:creator></item>
<item><title>Older</title><guid>https://test.substack.com/p/zero</guid><pubDate>Sun, 01 Nov 2026 14:00:00 GMT</pubDate></item>
</channel></rss>`

const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Test Channel</title>
<link rel="alternate" href="https://www.youtube.com/channel/UCxxxxxxxxxxxxxxxxxxxxxx"/>
<entry><title>Video A</title><link rel="alternate" href="https://www.youtube.com/watch?v=a"/><published>2026-12-03T10:00:00+00:00</published><author><name>Test Channel</name></author></entry>
<entry><title>Video B</title><link href="https://www.youtube.com/watch?v=b"/><updated>2026-11-20T10:00:00Z</updated></entry>
</feed>`

test("rss 2.0", () => {
  const f = parseFeed(RSS)
  assert.equal(f.title, "Test Letters")
  assert.equal(f.items.length, 2)
  assert.deepEqual(f.items[0], { title: "Skincare & budgets", link: "https://test.substack.com/p/one", published: "2026-11-30T14:00:00.000Z", author: "Tess Writer" })
  assert.equal(f.items[1].link, "https://test.substack.com/p/zero")
})

test("atom", () => {
  const f = parseFeed(ATOM)
  assert.equal(f.title, "Test Channel")
  assert.equal(f.link, "https://www.youtube.com/channel/UCxxxxxxxxxxxxxxxxxxxxxx")
  assert.equal(f.items[0].link, "https://www.youtube.com/watch?v=a")
  assert.equal(f.items[0].author, "Test Channel")
  assert.equal(f.items[1].published, "2026-11-20T10:00:00.000Z")
})

test("recency for posted_within_days", () => {
  const items = parseFeed(ATOM).items
  assert.equal(lastPostedAt(items), "2026-12-03T10:00:00.000Z")
  const now = new Date("2026-12-05T00:00:00Z")
  assert.equal(postedWithin(items, 7, now), true)
  assert.equal(postedWithin(items, 1, now), false)
  assert.equal(postedWithin([], 30, now), false)
})

test("feed URLs", () => {
  assert.equal(feedFor("https://tess.substack.com/p/x"), "https://tess.substack.com/feed")
  assert.equal(feedFor("https://medium.com/@tess.w"), "https://medium.com/feed/@tess.w")
  assert.equal(feedFor("https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv"), "https://www.youtube.com/feeds/videos.xml?channel_id=UCabcdefghijklmnopqrstuv")
  assert.equal(feedFor("https://instagram.com/x"), null)
  assert.deepEqual(
    discoverFeeds(`<link rel="alternate" type="application/rss+xml" href="/feed.xml"><link rel="stylesheet" href="a.css">`, "https://blog.test/post"),
    ["https://blog.test/feed.xml"],
  )
})
