export type GraphNode = {
  id: string
  name: string
  line: string
  x: number
  y: number
  tone: string
  take: string
  path: string[]
  strength: string
  action: string
}

export type GraphEdge = {
  a: string
  b: string
  label: string
}

export const graphNodes: GraphNode[] = [
  {
    id: "rohan",
    name: "Rohan",
    line: "You",
    x: 480,
    y: 420,
    tone: "#5B4BFF",
    take: "This is your graph. Everyone else is someone you already know, or someone they can reach. StanOS only asks a person after you say yes.",
    path: ["Rohan"],
    strength: "You",
    action: "Open your thread",
  },
  {
    id: "priya",
    name: "Priya",
    line: "Friend",
    x: 250,
    y: 240,
    tone: "#2E2A6B",
    take: "You and Priya follow each other, and your Instagram export has a real DM thread. She is the person I would ask first for anyone in Toronto.",
    path: ["Rohan", "Priya"],
    strength: "Strong",
    action: "Open thread",
  },
  {
    id: "jess",
    name: "Jess",
    line: "Makeup, 48k",
    x: 130,
    y: 110,
    tone: "#8B7CFF",
    take: "Priya knows Jess, and Jess follows her back. I would ask Priya before Jess hears your name. The ask is a workshop around your content planner.",
    path: ["Rohan", "Priya", "Jess"],
    strength: "One intro away",
    action: "Ask Priya",
  },
  {
    id: "sam",
    name: "Sam",
    line: "Going tonight",
    x: 730,
    y: 220,
    tone: "#6E5CFF",
    take: "Sam is in your contacts and on tonight's Luma list. He is the friend in the room who can introduce you to Lena.",
    path: ["Rohan", "Sam"],
    strength: "Strong",
    action: "Open thread",
  },
  {
    id: "lena",
    name: "Lena",
    line: "Cohere",
    x: 860,
    y: 100,
    tone: "#4C3FD0",
    take: "Lena is at the event and Sam knows her from Cohere. Nothing has been sent. This still needs your yes.",
    path: ["Rohan", "Sam", "Lena"],
    strength: "Needs your yes",
    action: "Review the ask",
  },
  {
    id: "maya",
    name: "Maya",
    line: "On X",
    x: 700,
    y: 600,
    tone: "#3D3858",
    take: "You and Maya follow each other on X. She follows the creator partnerships lead at Vercel, so a forward from her is the clean path.",
    path: ["Rohan", "Maya"],
    strength: "Warm",
    action: "Open thread",
  },
  {
    id: "vercel",
    name: "Vercel",
    line: "Partnerships",
    x: 860,
    y: 740,
    tone: "#1B1730",
    take: "The partnerships lead is not someone you know. Maya can forward a three-line pitch from your X account, and only after you approve that exact message.",
    path: ["Rohan", "Maya", "Vercel"],
    strength: "One intro away",
    action: "Review the ask",
  },
]

export const graphEdges: GraphEdge[] = [
  { a: "rohan", b: "priya", label: "Follow each other" },
  { a: "priya", b: "jess", label: "Follows back" },
  { a: "rohan", b: "sam", label: "In your contacts" },
  { a: "sam", b: "lena", label: "Knows from Cohere" },
  { a: "rohan", b: "maya", label: "Follow each other" },
  { a: "maya", b: "vercel", label: "Follows their lead" },
]
