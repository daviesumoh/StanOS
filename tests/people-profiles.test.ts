import assert from "node:assert/strict"
import { it } from "node:test"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { PeopleView } from "@/components/ui/PeopleView"
import { accountNetworkGraph } from "@/lib/account/network-graph"
import { addConnection, addPerson, type NetPerson, type NetHandle } from "@/lib/tools/network-data"
import { createMemoryStore } from "@/lib/db/memory"
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime"
import { LivingNetwork } from "@/components/ui/LivingNetwork"

// Next supplies the JSX runtime; tsx uses classic JSX with this repo's preserve setting.
Object.assign(globalThis, { React })

it("opens an imported graph contact in People before any introductions, without exposing other accounts' contacts", () => {
  const store = createMemoryStore()
  const { user } = store.createUser({ phone: "+14165550981" })
  for (const [id, name, owner] of [["profile-first", "First Contact", user.id], ["profile-selected", "Imported Contact", user.id], ["profile-foreign", "Private Foreign Contact", "another-user"]]) {
    addPerson({ id, name, bio: "Engineer", city: "Toronto", org: null, role: null, followers: null } as unknown as NetPerson,
      [{ person_id: id, platform: "x", handle: id, url: `https://x.com/${id}` } as unknown as NetHandle])
    addConnection({ user_id: owner, person_id: id, i_follow: true, source: "x_scrape" })
  }
  const { people } = accountNetworkGraph(user, [])
  const html = renderToStaticMarkup(React.createElement(PeopleView, { people, selected: "profile-selected" }))
  assert.equal(people.length, 2)
  assert.match(html, /class="profile-name">Imported Contact<\/h1>/)
  assert.match(html, /href="https:\/\/x.com\/profile-selected"/)
  assert.doesNotMatch(html, /Private Foreign Contact/)
})

it("shows an unavailable profile instead of silently opening a different person", () => {
  const people = [{ id: "other", name: "Someone Else", line: "", tone: "", city: "", handle: "", platform: "X", tie: "", source: "", profileUrl: null }]
  const html = renderToStaticMarkup(React.createElement(PeopleView, { people, selected: "missing-contact" }))
  assert.match(html, /Person unavailable/)
  assert.doesNotMatch(html, /class="profile-name">Someone Else/)
  assert.match(html, /aria-label="Back to people"/)
})

it("keeps the requested missing-profile state usable when the account has no people", () => {
  const html = renderToStaticMarkup(React.createElement(PeopleView, { people: [], selected: "missing-contact" }))
  assert.match(html, /Person unavailable/)
  assert.match(html, /Your imported contacts and people from introductions will appear here/)
})

it("renders emoji headlines without splitting a surrogate pair during truncation", () => {
  const noop = () => {}
  const router: AppRouterInstance = { back: noop, forward: noop, refresh: noop, push: noop, replace: noop, prefetch: noop }
  const graph = React.createElement(LivingNetwork, {
    model: { nodes: [{ id: "emoji-contact", name: "Imported Contact", line: "co-founder @shipper_now 🚀 building", cluster: 0, weight: 1 }], links: [], groups: [{ id: 0, label: "X" }] },
    profiles: [], counts: { all: 0, attention: 0, progress: 0, done: 0, closed: 0 }, label: "",
  })
  const html = renderToStaticMarkup(React.createElement(AppRouterContext.Provider, { value: router }, graph))
  assert.match(html, /co-founder @shipper_now 🚀/)
  assert.doesNotMatch(html, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
  assert.equal(Buffer.from(html, "utf8").toString("utf8"), html, "server encoding preserves the text the client receives")
})
