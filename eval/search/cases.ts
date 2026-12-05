// Labelled niche queries over fixtures/network.json. `relevant` lists seed person-id suffixes
// (the last three hex digits). Most queries use words the seed bios don't contain, which is
// the case semantic search exists for; a few ("makeup", "toronto makeup creator") are
// keyword-friendly controls.

export interface SearchCase { query: string; relevant: string[]; note?: string }

export const CASES: SearchCase[] = [
  { query: "makeup", relevant: ["064", "065", "066", "068"], note: "control: literal word" },
  { query: "toronto makeup creator", relevant: ["064", "065", "066"], note: "control" },
  { query: "beauty influencer", relevant: ["064", "065", "066", "068"] },
  { query: "glam artist for weddings", relevant: ["065", "064"] },
  { query: "cosmetics tutorials", relevant: ["064", "065", "066", "068"] },
  { query: "videographer", relevant: ["067", "00f"] },
  { query: "photographer for brand shoots", relevant: ["067", "00f"] },
  { query: "venture capital investor", relevant: ["011"] },
  { query: "startup founders network", relevant: ["00c"] },
  { query: "podcast producer", relevant: ["013"] },
  { query: "product packaging designer", relevant: ["012"] },
  { query: "tech journalist", relevant: ["00d"] },
  { query: "pop-up market organizer", relevant: ["010"] },
  { query: "event goer who knows everyone", relevant: ["00b"] },
  { query: "design agency", relevant: ["00e", "012"] },
]
