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
  self?: boolean
  about: string
  city: string
  platform: string
  handle: string
  followers: number | null
  audience?: string
}

export type GraphEdge = {
  a: string
  b: string
  label: string
}
