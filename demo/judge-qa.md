# Judge questions: prepared answers (draft)

Keep each answer to two or three sentences on stage.

## "Isn't this just a connector app?"
A connector app shows you a graph and leaves the asking to you. StanOS does the part people avoid: it picks the friend most likely to say yes, writes the ask, gets the friend's yes, and makes the intro. It learns from who said yes, and it ties the intro to a real offer through the Stan store.

## "Where does the data come from? Isn't scraping against the rules?"
Your side of the graph comes from your own data export, which Instagram and LinkedIn give you for exactly this purpose. The other side is public profile information: who a creator follows, their public posts. We only read logged-in pages through a browser session you connect and approve per site, and that path is off by default.

## "My friends never agreed to be in this."
Friends aren't contacted or exposed without the user approving each ask with Face ID, and the friend decides whether to say yes. We store the minimum: who follows whom and interaction counts, not message content. Event guest lists are deleted after the event. A friend can opt out and never be suggested again (not built yet: say "planned" if pressed).

## "What stops the agent from spamming people or acting as the wrong user?"
Every request gets a server-issued ticket. The model's tools don't take a user ID, so it can't choose whose accounts it uses. Sends need Face ID. Nobody has more than one open ask at a time, and anyone asked in the last 14 days is ranked lower.

## "How do you know the ranking works?"
Today it's a simple, explainable score: how close you are to the friend, times how close the friend is to the target, times whether the friend is free to be asked, times their past yes rate. It works for a brand-new user from public follows alone. Every intro records each answer and outcome, and once there are enough, the point values get fitted to which paths actually connected.

## "Why would a friend bother?"
It's one text, it comes from someone they know, and they get credit: when someone they introduced buys from the creator's Stan store, they're thanked by name.

## "Why iMessage?"
It's where people already talk to friends. Nothing to install for the user or the friend, and asks arrive in the same thread as everything else.

## "What's the business?"
It sits naturally inside Stan: creators already sell there, and every intro that leads to a collab or a sale is revenue Stan can attribute.
