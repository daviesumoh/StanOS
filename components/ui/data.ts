import { LINQ_NUMBER_DISPLAY } from "@/lib/linq/number"

export type Author = "stan" | "you" | "friend"

export type Message = {
  id: string
  from: Author
  text: string
  time: string
}

export type Intro = {
  id: string
  name: string
  handle: string
  preview: string
  time: string
  tone: string
  status: "Waiting on Priya" | "Needs your yes" | "Looking" | "Open"
  city: string
  audience: string
  path: string
  channel: string
  offering: string
  messages: Message[]
  needsYes: boolean
}

export const intros: Intro[] = [
  {
    id: "jess",
    name: "Jess Chen",
    handle: "@glambyjess",
    preview: "Asked Priya. Waiting on her yes.",
    time: "4:04 PM",
    tone: "#6E5CFF",
    status: "Waiting on Priya",
    city: "Toronto",
    audience: "48.2k on Instagram",
    path: "Priya Shah follows Jess, and Jess follows her back.",
    channel: "iMessage, in Priya's thread",
    offering: "Co-host a workshop around your content planner",
    needsYes: false,
    messages: [
      {
        id: "m1",
        from: "stan",
        text: "Priya knows @glambyjess, and Jess follows her back. Ask Priya to introduce you for the workshop?",
        time: "4:02 PM",
      },
      { id: "m2", from: "you", text: "YES", time: "4:03 PM" },
      {
        id: "m3",
        from: "stan",
        text: "Asked Priya in her own thread. Nothing goes to Jess until Priya says yes. If she passes, or three days go quiet, I'll bring the next path.",
        time: "4:04 PM",
      },
    ],
  },
  {
    id: "lena",
    name: "Lena Park",
    handle: "Cohere",
    preview: "Sam is going and knows Lena. Ask Sam?",
    time: "9:41 AM",
    tone: "#5B4BFF",
    status: "Needs your yes",
    city: "At tonight's Luma",
    audience: "Design, Cohere",
    path: "Sam Adeyemi is going and knows Lena from Cohere.",
    channel: "iMessage, in Sam's thread, after you say yes",
    offering: "A ten-minute intro by the stage",
    needsYes: true,
    messages: [
      {
        id: "m4",
        from: "stan",
        text: "Sam is going tonight and knows Lena from Cohere. Ask Sam to introduce you there?",
        time: "9:41 AM",
      },
    ],
  },
  {
    id: "vercel",
    name: "Vercel partnerships",
    handle: "Creator team",
    preview: "Maya follows their partnerships lead.",
    time: "Yesterday",
    tone: "#2E2A6B",
    status: "Open",
    city: "Remote",
    audience: "X",
    path: "Maya Chen follows their creator partnerships lead.",
    channel: "X DM from your account, after you say yes",
    offering: "A three-line pitch Maya can forward",
    needsYes: true,
    messages: [
      {
        id: "m5",
        from: "stan",
        text: "Maya follows the creator partnerships lead at Vercel. Ask her to forward a three-line pitch from your account on X?",
        time: "Yesterday",
      },
    ],
  },
  {
    id: "search",
    name: "Toronto makeup",
    handle: "20k–100k",
    preview: "Still matching creators you can reach.",
    time: "Tue",
    tone: "#8B7CFF",
    status: "Looking",
    city: "Toronto",
    audience: "Posted in the last month",
    path: "No friend path yet. The next scrape is still running.",
    channel: "I'll text you when a path is ready",
    offering: "Collab with a makeup creator",
    needsYes: false,
    messages: [
      {
        id: "m6",
        from: "you",
        text: "Collab with a Toronto makeup creator, 20k to 100k followers. Someone I know should intro me.",
        time: "Tue",
      },
      {
        id: "m7",
        from: "stan",
        text: "On it. I'm checking who you follow against creators in that range. I'll text you when someone you know can make the intro.",
        time: "Tue",
      },
    ],
  },
]

export type Person = {
  id: string
  name: string
  line: string
  tone: string
  city: string
  handle: string
  platform: string
  tie: string
  source: string
}

export const people: Person[] = [
  {
    id: "priya",
    name: "Priya Shah",
    line: "Friend · you follow each other",
    tone: "#2E2A6B",
    city: "Toronto",
    handle: "@priyashah",
    platform: "Instagram",
    tie: "Strong. DMs in your export, and she follows you back.",
    source: "Public following, plus your Instagram export",
  },
  {
    id: "jess",
    name: "Jess Chen",
    line: "Makeup · 48.2k",
    tone: "#8B7CFF",
    city: "Toronto",
    handle: "@glambyjess",
    platform: "Instagram",
    tie: "No direct tie. Priya is the path.",
    source: "Exa search, confirmed on SocialCrawl",
  },
  {
    id: "sam",
    name: "Sam Adeyemi",
    line: "Going to Luma tonight",
    tone: "#5B4BFF",
    city: "San Francisco",
    handle: "@samadeyemi",
    platform: "Contacts",
    tie: "Phone number is in your contacts.",
    source: "Contacts upload",
  },
  {
    id: "lena",
    name: "Lena Park",
    line: "Design · Cohere",
    tone: "#6E5CFF",
    city: "At tonight's Luma",
    handle: "Lena Park",
    platform: "Luma",
    tie: "Sam knows her. You don't, yet.",
    source: "Event guest list",
  },
  {
    id: "maya",
    name: "Maya Chen",
    line: "Follows a Vercel lead",
    tone: "#3D3858",
    city: "New York",
    handle: "@mayachen",
    platform: "X",
    tie: "You follow each other on X.",
    source: "X follows, via Composio once X is connected",
  },
]

export const accounts = [
  { group: "Messaging", name: "iMessage", detail: `${LINQ_NUMBER_DISPLAY} · the number you texted`, state: "Connected", action: "Open thread", href: "/inbox" },
  { group: "Network", name: "X", detail: "Search, follows, and DMs from your account", state: "Not connected", action: "Connect", href: "/connect/x" },
  { group: "Network", name: "Instagram export", detail: "DMs, comments, and likes. Stronger ties than a public follow.", state: "Waiting", action: "Upload", href: "/connect/export" },
  { group: "Network", name: "LinkedIn CSV", detail: "Connections export. Adds work ties the public scrape misses.", state: "Waiting", action: "Upload", href: "/connect/export" },
  { group: "Network", name: "Contacts", detail: "Phone numbers, so StanOS can text people you already know.", state: "Connected", action: "Replace", href: "/connect/export" },
  { group: "Store", name: "Stan store", detail: "Offerings StanOS can name in a collab ask.", state: "Not connected", action: "Paste link", href: "/connect/stan" },
]
