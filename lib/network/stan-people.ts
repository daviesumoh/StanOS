/** Real Stan people for the demo graph and the developer account's seeded network. */

export type StanAction = "connect" | "follow" | "message"

export type StanPerson = {
  name: string
  role: string
  /** First name of the mutual the paste named. */
  mutual: string
  /** How many other mutuals were listed beside that person. */
  others: number
  action: StanAction
  /** Cluster on the demo graph. */
  group: number
}

export const STAN_GROUPS = [
  { id: 0, label: "Engineering" },
  { id: 1, label: "Growth" },
  { id: 2, label: "Creators" },
  { id: 3, label: "Design" },
  { id: 4, label: "Creator success" },
  { id: 5, label: "Operators" },
]

type Row = [name: string, role: string, mutual: string, others: number, action: StanAction, group: number]

const ROWS: Row[] = [
  ["Ruby Lightbourn", "Creator Success Manager at Stan", "Brydon", 8, "connect", 4],
  ["Mateo Tannahill", "Creative associate at Stan, previously media lead at Lotus AI", "Sunny", 47, "connect", 3],
  ["Alexandra Covucci", "Customer Experience at Stan, leadership coach and facilitator", "Sunishth", 9, "connect", 4],
  ["Maleah Mathews", "Creative strategist and content creator, scaling brands through UGC", "Brydon", 4, "connect", 2],
  ["Jay Yang", "Scaling founder-led brands at Revenue Media Lab", "Dennis", 25, "connect", 1],
  ["Lagan Bansal", "Product Designer at Stan", "Sunny", 21, "connect", 3],
  ["Albert Wang", "Game is game", "Stanley", 5, "connect", 2],
  ["Lauren Carson", "Startup operations and community, scaling systems from 0 to 1", "Krish", 20, "connect", 5],
  ["Shelby McLean", "Creator Programs at Stan, creative consulting and social content", "Brydon", 6, "connect", 4],
  ["Fiona Wang", "Growth at Stan, Rotman Commerce", "Stanley", 40, "connect", 1],
  ["Ricky Patel", "Head of Engineering at Stan", "Sunishth", 29, "message", 0],
  ["Daniel Park", "Content lead at Stan", "Kabith", 126, "connect", 2],
  ["Anson Lin", "Growth Lead at Stan", "Jack", 100, "message", 1],
  ["Nick Tarmossin", "Building at Stan, content creator", "Dennis", 15, "connect", 2],
  ["Alexander Goldstone", "Growth, tech, and making cool things", "Kabith", 14, "connect", 1],
  ["Mihajlo Micic", "Software Engineer at Stan", "Jack", 74, "connect", 0],
  ["Leo Yu", "At Stan, creator", "Ashkan", 27, "connect", 2],
  ["Gabriel Schull", "Engineer at Stan", "Sunishth", 18, "connect", 0],
  ["Justin Badua", "Software Engineer at Stan", "Justin", 60, "message", 0],
  ["Jonathan Tsugawa", "Chief Vibes Officer at Stan for Creators", "Brydon", 14, "connect", 2],
  ["Daisy Yao", "Growing Stan and Intern Insider, University of Toronto", "Radin", 13, "connect", 5],
  ["Harilaos H.", "Compliance Lead and Manager of Trust & Safety at Stan", "Brydon", 11, "connect", 5],
  ["Alyssa Williams", "Chief of Staff at Stan", "Brydon", 12, "follow", 5],
  ["Charlie Smiles", "Brand and marketing at Stan", "Brydon", 4, "follow", 1],
  ["Oliver Chen", "Senior software engineer at Stan", "Stanley", 31, "message", 0],
  ["Nadine Curtin", "Head of Support at Stan", "Sunny", 8, "connect", 4],
  ["Araf A Alam", "Senior Software Engineer at Stan", "Mohammad Mashrur Mahtab", 63, "connect", 0],
  ["Enoch Song", "Marketing intern at Blossom, TMU", "Sunishth", 13, "connect", 1],
  ["Catherine Podell", "Sr. Manager, Customer Experience at Stanley for Business", "Jack", 11, "connect", 4],
  ["Cassie Crosbie", "Sr. Ops at Stan", "Sunny", 21, "connect", 5],
  ["Thezyrie Amarouche", "Full-stack software engineer", "Brydon", 2, "connect", 0],
  ["Alain Lai", "BBA at Laurier", "Kabith", 69, "connect", 1],
  ["Rene Thiang", "Design at Stan", "Ashkan", 59, "connect", 3],
  ["Rudraksh Monga", "Senior software engineer, previously at AWS", "Stanley", 38, "connect", 0],
  ["Lena Altaffer", "Senior Accounting Manager at Stan", "Brydon", 3, "connect", 5],
  ["Kelindi Kumar", "Software Engineer at Stan", "Brydon", 8, "connect", 0],
  ["Aaron Campos", "Creative strategist and producer at Stan", "Jay", 2, "follow", 2],
  ["Esther Wang", "EA at Stan, runs Canada's Best AI Hackathon", "Jack", 21, "message", 5],
  ["Sara Mengesha", "Global community builder, event strategist, and storyteller", "Brydon", 3, "connect", 5],
  ["Michael Im", "Assistant Creative Director at Wayward Creative Studio", "Brydon", 20, "connect", 3],
  ["Vinícius Porfirio Purgato", "Software Engineer at Stan, teaches AI engineering", "Stanley", 54, "message", 0],
  ["Kelechukwu Udonsi", "AI and security leader", "Sunny", 10, "follow", 5],
  ["Lukas Grabiec", "Head of Legal at Stan", "Brydon", 4, "connect", 5],
  ["Casey Riemersma", "Creator Support at Stan", "Brydon", 7, "connect", 4],
  ["Evan Yue", "Video producer, editor, and videographer", "Jack", 9, "connect", 2],
  ["Erika Soto", "Creative director and brand strategist", "Brydon", 3, "connect", 3],
  ["Alicia Teltz", "Personal brand and thought leadership", "Michael", 2, "follow", 2],
  ["Farrukh Sultanov", "Co-founder of Bundleby, Stan Launchpad", "Stanley", 12, "connect", 1],
  ["Ritvik Shankar", "Founding Data Scientist and AI GTM lead at Stan", "Sunny", 14, "connect", 1],
  ["Austin Hankwitz", "Co-founder and CEO of Witz Ventures, host of Rich Habits", "Brydon", 2, "follow", 2],
  ["Sean Kielar", "Creator economy and partnerships lead at Stan", "Brydon", 2, "follow", 1],
  ["Mason T.", "Forward-deployed engineer at Stan", "Brydon", 4, "follow", 0],
  ["Ruibin Wang", "Data and AI at Stan", "Sunny", 11, "follow", 1],
  ["Banky Adebajo", "Software Engineer at Stan, previously at Wealthsimple", "Brydon", 3, "connect", 0],
  ["Eddie Song", "Coder by profession, creator at heart", "Brydon", 6, "connect", 0],
  ["Laura-may Keohane", "Communications coach and consultant", "Brydon", 1, "connect", 5],
  ["Rebecca Grace", "Operator at Stan, AI experimenter", "Brydon", 2, "connect", 5],
  ["Emily Cerrito", "Product at Stan Store", "Brydon", 0, "connect", 5],
  ["Hayden N.", "Data scientist", "Brydon", 2, "connect", 0],
  ["Dominic Mortimer", "Data Science Lead at Stan", "Sunny", 7, "connect", 1],
  ["Beatrice N.", "Fractional people and talent leader", "Brydon", 0, "connect", 5],
  ["Jonny Davies", "Chief Operating Officer at HelpBnk, co-founder at Dream Group", "Fahmi", 0, "follow", 5],
  ["Logan Geddes", "Creator support and operations lead at Stan", "Brydon", 2, "connect", 4],
  ["Athena O.", "Manager of Creator Support at Stan Store", "Brydon", 1, "connect", 4],
  ["Terrell Estime", "Creator economy, Wharton MBA", "Nathaneo", 1, "connect", 5],
  ["Daphne Armstrong", "Creator Success at Stan", "Brydon", 1, "connect", 4],
  ["Matt Socha", "Senior full-stack engineer", "Brydon", 2, "connect", 0],
  ["Mustafa Sönmez", "Motion graphic designer at Stan", "Sunny", 2, "connect", 3],
  ["Derrick Wu", "Head of Finance at Stan", "Brydon", 0, "follow", 5],
  ["Melua Chance", "Creator partnerships and strategy, previously at TikTok", "Brydon", 3, "connect", 1],
  ["Ovidiu Donciu", "Quality engineering lead and AI builder", "Brydon", 2, "connect", 0],
  ["Heewon Ahn", "Web developer", "Brydon", 1, "follow", 0],
  ["Lauren Bachman", "Lead content creator", "Brydon", 0, "connect", 2],
  ["Zhiyuan Zhang", "Senior full-stack engineer at Stan", "Brydon", 0, "follow", 0],
  ["Valerie Choe", "Partnerships and GTM at Stan", "Brydon", 0, "follow", 1],
  ["Jay Chopra", "Operations and Growth Lead at Stan, Toronto", "Brydon", 0, "follow", 1],
]

export const STAN_PEOPLE: StanPerson[] = ROWS.map(([name, role, mutual, others, action, group]) => ({
  name, role, mutual, others, action, group,
}))

export const STAN_NAMES = new Set(STAN_PEOPLE.map((person) => person.name))

/** A job at Stan, not an intern, a launchpad founder, or a fractional advisor. */
export function isStanStaff(person: StanPerson) {
  return /\b(at Stan|Stan Store)\b/i.test(person.role) && !/\bintern\b|\blaunchpad\b|\bfractional\b/i.test(person.role)
}

/** The headline itself places them in Toronto. The paste has no city field beyond that. */
export function isTorontoHint(person: StanPerson) {
  return /\btoronto\b|\brotman\b/i.test(person.role)
}

/** Full-time Stan people for the living graph. Toronto headlines come first, then a mix of teams. */
export function graphStaff(limit = 31): StanPerson[] {
  const staff = STAN_PEOPLE.filter(isStanStaff)
  const toronto = staff.filter(isTorontoHint)
  const buckets = STAN_GROUPS.map((group) => staff.filter((person) => person.group === group.id && !isTorontoHint(person)))
  const picked = [...toronto]
  while (picked.length < limit && buckets.some((bucket) => bucket.length)) {
    for (const bucket of buckets) {
      const next = bucket.shift()
      if (!next) continue
      picked.push(next)
      if (picked.length >= limit) break
    }
  }
  return picked.slice(0, limit)
}

export const GRAPH_STAFF = graphStaff()

/** Connectors a connect or message actually runs through, busiest first. */
export const STAN_CONNECTORS: string[] = [...new Set(STAN_PEOPLE.filter((person) => person.action !== "follow").map((person) => person.mutual))]
  .sort((a, b) => connectorDegree(b) - connectorDegree(a))

function connectorDegree(name: string) {
  return STAN_PEOPLE.filter((person) => person.mutual === name && person.action !== "follow").length
}

export function mutualLine(mutual: string, others: number) {
  if (others <= 0) return `${mutual} is a mutual connection.`
  if (others === 1) return `${mutual} and 1 other mutual connection.`
  return `${mutual} and ${others} other mutual connections.`
}

/** Intro reason. A "Via …" prefix means the connector is on the graph. */
export function stanTie(person: StanPerson) {
  const line = mutualLine(person.mutual, person.others)
  if (person.action === "follow") return `${line} No confirmed intro path yet.`
  const via = `Via ${person.mutual}. ${line}`
  return person.action === "message" ? `${via} You can message them.` : via
}
