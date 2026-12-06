"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { Minus, Plus, Search, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import type { GraphModel, GraphNode } from "@/components/ui/graph-data"
import type { LivingModel } from "@/components/ui/living-graph-data"
import { GRAPH_STAFF } from "@/lib/network/stan-people"
import { MapSheet } from "@/components/ui/NetworkGraph"
import { hueOf, initialsOf } from "@/components/ui/workspace"

const W = 1120
const H = 1000
const CX = W / 2
const CY = H / 2
const FOCAL = 820
const TONES = ["progress", "done", "attention", "closed"] as const
type Tone = (typeof TONES)[number]
type Vec = { x: number; y: number; z: number }
type Flat = { x: number; y: number; s: number; z: number }

type Seat = {
  id: string
  name: string
  line: string
  role: "you" | "hub" | "person"
  tone: Tone
  shapes: Vec[]
}

type Arc = { a: string; b: string; tone: Tone; bend: number }

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** Same digits on the server and the client, so hydration does not fight the last float bit. */
function px(value: number) {
  return Math.round(value * 100) / 100
}

function hash(value: string) {
  let state = 2166136261
  for (let index = 0; index < value.length; index++) {
    state ^= value.charCodeAt(index)
    state = Math.imul(state, 16777619)
  }
  return (state >>> 0) / 4294967296
}

function ease(t: number) {
  return 1 - (1 - t) ** 3
}

function scene(model: LivingModel): { seats: Seat[]; arcs: Arc[] } {
  const you = model.nodes.find((node) => node.id === "you")
  const rest = model.nodes.filter((node) => node.id !== "you")
  const clusters = [...new Set(rest.map((node) => node.cluster))].sort((a, b) => a - b)
  const label = new Map(model.groups.map((group) => [group.id, group.label]))
  const perCluster = rest.length <= 28 ? rest.length : 5
  const staffOrder = new Map(GRAPH_STAFF.map((person, index) => [person.name, index]))
  const staffNodes = rest
    .filter((node) => staffOrder.has(node.name))
    .sort((a, b) => (staffOrder.get(a.name) ?? 0) - (staffOrder.get(b.name) ?? 0))
    .slice(0, 31)
  const picked: Array<{ id: string; name: string; line: string; role: Seat["role"]; tone: Tone; cluster: number; index: number; count: number }> = []
  if (you) picked.push({ id: you.id, name: you.name, line: "You", role: "you", tone: "progress", cluster: -1, index: 0, count: 1 })
  const pool = staffNodes.length
    ? staffNodes
    : clusters.flatMap((cluster) => rest.filter((node) => node.cluster === cluster).sort((a, b) => b.weight - a.weight).slice(0, perCluster))
  const limited = staffNodes.length ? pool : pool.slice(0, 31)
  clusters.forEach((cluster, clusterIndex) => {
    const group = limited.filter((node) => node.cluster === cluster)
    group.forEach((node, index) => {
      picked.push({
        id: node.id,
        name: node.name,
        line: node.line || label.get(cluster) || "Network",
        role: index === 0 ? "hub" : "person",
        tone: TONES[clusterIndex % TONES.length],
        cluster,
        index,
        count: group.length,
      })
    })
  })
  const shown = picked
  const seenInCluster = new Map<number, number>()
  for (const node of shown) {
    if (node.role === "you") continue
    const index = seenInCluster.get(node.cluster) ?? 0
    node.index = index
    seenInCluster.set(node.cluster, index + 1)
  }
  for (const node of shown) {
    if (node.role === "you") continue
    node.count = seenInCluster.get(node.cluster) ?? 1
    node.role = node.index === 0 ? "hub" : "person"
  }
  const clusterCount = Math.max(1, clusters.length)
  const seats: Seat[] = shown.map((node, order) => {
    const clusterIndex = Math.max(0, clusters.indexOf(node.cluster))
    const span = (Math.PI * 2) / clusterCount
    const angle = -Math.PI / 2 + clusterIndex * span + ((node.index + 0.5) / Math.max(1, node.count)) * span * 0.82
    const jitter = hash(node.id)
    const jitterY = hash(`${node.id}:y`)
    const golden = order * Math.PI * (3 - Math.sqrt(5))
    const gy = shown.length < 2 ? 0 : 1 - (order / (shown.length - 1)) * 2
    const gr = Math.sqrt(Math.max(0, 1 - gy * gy))
    const sphere: Vec = node.role === "you"
      ? { x: 0, y: 0, z: 40 }
      : { x: Math.cos(golden) * gr * 300, y: gy * 250, z: Math.sin(golden) * gr * 300 }
    const ring = node.role === "you" ? 0 : node.role === "hub" ? 150 : 250
    const bowl: Vec = {
      x: Math.cos(angle) * ring,
      y: node.role === "you" ? -30 : 40 + (node.role === "hub" ? 0 : 90) + (jitter - 0.5) * 24,
      z: Math.sin(angle) * ring,
    }
    const lobe = node.role === "you" ? { x: 0, y: 0, z: 0 } : {
      x: Math.cos(clusterIndex * span) * 230 + (jitter - 0.5) * 110,
      y: ((clusterIndex % 2 === 0 ? -1 : 1) * 80) + (jitterY - 0.5) * 90,
      z: Math.sin(clusterIndex * span) * 230 + (jitter - 0.5) * 80,
    }
    return { id: node.id, name: node.name, line: node.line, role: node.role, tone: node.tone, shapes: [sphere, bowl, lobe] }
  })
  const ids = new Set(seats.map((seat) => seat.id))
  const toneOf = new Map(seats.map((seat) => [seat.id, seat.tone]))
  const arcs: Arc[] = []
  const seen = new Set<string>()
  const add = (a: string, b: string, tone: Tone) => {
    if (!ids.has(a) || !ids.has(b) || a === b) return
    const key = a < b ? `${a}|${b}` : `${b}|${a}`
    if (seen.has(key)) return
    seen.add(key)
    arcs.push({ a, b, tone, bend: arcs.length % 2 === 0 ? 18 : -18 })
  }
  for (const link of model.links) {
    add(link.a, link.b, toneOf.get(link.a) ?? toneOf.get(link.b) ?? "progress")
  }
  // A link through someone who is not drawn still joins the people who are.
  const neighbors = new Map<string, string[]>()
  for (const link of model.links) {
    const left = neighbors.get(link.a) ?? []
    left.push(link.b)
    neighbors.set(link.a, left)
    const right = neighbors.get(link.b) ?? []
    right.push(link.a)
    neighbors.set(link.b, right)
  }
  for (const [id, next] of neighbors) {
    if (ids.has(id)) continue
    const ends = next.filter((other) => ids.has(other))
    const hub = ends[0]
    if (!hub) continue
    for (const other of ends.slice(1)) add(hub, other, toneOf.get(other) ?? toneOf.get(hub) ?? "progress")
  }
  const byCluster = new Map<number, string[]>()
  for (const node of shown) {
    if (node.role === "you") continue
    const list = byCluster.get(node.cluster) ?? []
    list.push(node.id)
    byCluster.set(node.cluster, list)
  }
  for (const members of byCluster.values()) {
    const hub = members[0]
    if (!hub) continue
    add("you", hub, toneOf.get(hub) ?? "progress")
    for (const id of members.slice(1)) add(hub, id, toneOf.get(id) ?? "progress")
  }
  return { seats, arcs }
}

/** People the living graph actually draws, so search and ask stay on this same map. */
export function livingSeatIds(model: LivingModel): string[] {
  return scene(model).seats.map((seat) => seat.id)
}

function radiusOf(role: Seat["role"]) {
  return role === "you" ? 34 : role === "hub" ? 26 : 22
}

function mixVec(seat: Seat, from: number, to: number, amount: number): Vec {
  const a = seat.shapes[from]
  const b = seat.shapes[to]
  return { x: a.x + (b.x - a.x) * amount, y: a.y + (b.y - a.y) * amount, z: a.z + (b.z - a.z) * amount }
}

function project(point: Vec, yaw: number, pitch: number, flat = 0): Flat {
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const x1 = point.x * cy + point.z * sy
  const z1 = -point.x * sy + point.z * cy
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const y2 = point.y * cp - z1 * sp
  const z2 = point.y * sp + z1 * cp
  const depth = FOCAL / (FOCAL + z2)
  const persp = 1 - flat
  const shaped = Math.min(1.08, Math.max(0.92, depth))
  return { x: CX + x1 * 1.45, y: CY + y2 * 1.45, s: 1 + (shaped - 1) * persp, z: z2 * persp }
}

function approach<K>(values: Map<K, number>, key: K, target: number, glide: number) {
  const current = values.get(key)
  const next = current === undefined ? target : current + (target - current) * glide
  values.set(key, next)
  return next
}

function curve(from: Flat, to: Flat, r1: number, r2: number, bend: number) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const x1 = from.x + ux * r1
  const y1 = from.y + uy * r1
  const x2 = to.x - ux * r2
  const y2 = to.y - uy * r2
  const cx = (x1 + x2) / 2 - uy * bend
  const cy = (y1 + y2) / 2 + ux * bend
  return `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`
}

export function LivingNetwork({
  model,
  profiles,
  counts,
  href,
  label,
  onExpand,
  toolbar = false,
  focusId = null,
  focusToken = 0,
  onSelect,
}: {
  model: LivingModel
  profiles: GraphNode[]
  counts: GraphModel["counts"]
  href?: string
  label: string
  onExpand?: () => void
  /** Search on this same graph, instead of swapping in another map. */
  toolbar?: boolean
  focusId?: string | null
  /** Changes on every ask or search, so the same person can be isolated again. */
  focusToken?: number
  onSelect?: (id: string, mode?: "select" | "toggle") => void
}) {
  const router = useRouter()
  const built = useMemo(() => scene(model), [model])
  const cards = useMemo(() => new Map(profiles.map((node) => [node.id, node])), [profiles])
  const cardsRef = useRef(cards)
  cardsRef.current = cards
  const nodeRefs = useRef(new Map<string, SVGGElement>())
  const edgeRefs = useRef(new Map<number, SVGPathElement>())
  const flowRefs = useRef(new Map<number, SVGPathElement>())
  const boardRef = useRef<SVGSVGElement>(null)
  const hover = useRef<string | null>(null)
  const turn = useRef({ yaw: 0.4, pitch: 0.22 })
  const focusRef = useRef<string | null>(null)
  const openIdRef = useRef<string | null>(null)
  const focusTokenRef = useRef(0)
  const cameraRef = useRef({ zoom: 1, target: 1, panX: 0, panY: 0, targetX: 0, targetY: 0 })
  const toolbarRef = useRef(toolbar)
  const onSelectRef = useRef(onSelect)
  focusRef.current = focusId
  focusTokenRef.current = focusToken
  toolbarRef.current = toolbar
  onSelectRef.current = onSelect
  const [query, setQuery] = useState("")
  const [openId, setOpenId] = useState<string | null>(null)
  openIdRef.current = openId
  const [rendered, setRendered] = useState(false)
  const [shown, setShown] = useState(false)
  const open = openId ? cards.get(openId) ?? null : null
  const needle = query.trim().toLowerCase()
  const hits = needle
    ? built.seats.filter((seat) => {
        if (seat.id === "you") return false
        const profile = cards.get(seat.id)
        return `${seat.name} ${seat.line} ${profile?.line ?? ""} ${profile?.city ?? ""} ${profile?.handle ?? ""} ${profile?.take ?? ""}`.toLowerCase().includes(needle)
      })
    : []

  function chooseSeat(id: string) {
    setQuery("")
    setOpenId(id)
    onSelect?.(id, "select")
  }

  function zoomBy(factor: number) {
    const camera = cameraRef.current
    camera.target = Math.min(3.2, Math.max(0.65, camera.target * factor))
  }

  useEffect(() => {
    if (openId) {
      setRendered(true)
      const frame = requestAnimationFrame(() => setShown(true))
      return () => cancelAnimationFrame(frame)
    }
    setShown(false)
    const timer = window.setTimeout(() => setRendered(false), 320)
    return () => window.clearTimeout(timer)
  }, [openId])

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    let frame = 0
    let running = true
    const seats = built.seats
    const arcs = built.arcs
    const byId = new Map(seats.map((seat) => [seat.id, seat]))
    let shownShape = 0
    let nextShape = 0
    let mix = 0
    let morphStart = 0
    const drag = { active: false, x: 0, y: 0, yaw: 0, pitch: 0, panX: 0, panY: 0, moved: false }
    const placed = new Map<string, Flat & { reach: number }>()
    const hold: { for: string; yaw: number; pitch: number; baseYaw: number; basePitch: number } = { for: "", yaw: 0, pitch: 0, baseYaw: 0, basePitch: 0 }
    const fades = new Map<string, number>()
    const edgeFades = new Map<number, number>()
    const scales = new Map<string, number>()
    let flat = 0
    let iso = 1
    let offsetX = 0
    let offsetY = 0

    function local(event: { clientX: number; clientY: number }) {
      const rect = boardRef.current?.getBoundingClientRect()
      if (!rect?.width || !rect.height) return { x: 0, y: 0 }
      return { x: ((event.clientX - rect.left) / rect.width) * W, y: ((event.clientY - rect.top) / rect.height) * H }
    }

    function hit(x: number, y: number) {
      let best: { id: string; d: number } | null = null
      for (const [id, point] of placed) {
        const d = Math.hypot(point.x - x, point.y - y)
        if (d <= point.reach && (!best || d < best.d)) best = { id, d }
      }
      return best?.id ?? null
    }

    function paint(time: number) {
      const locked = focusRef.current
      const focus = locked || hover.current
      if (!reduce && !focus) {
        const desired = Math.floor(time / 8000) % 3
        if (desired !== shownShape && nextShape === shownShape) {
          nextShape = desired
          morphStart = time
        }
        if (nextShape !== shownShape) {
          mix = Math.min(1, (time - morphStart) / 680)
          if (mix >= 1) {
            shownShape = nextShape
            mix = 0
          }
        }
      }
      const amount = ease(mix)
      const glide = reduce ? 1 : 0.14
      const spinYaw = reduce ? 0.55 : time * 0.00012 + turn.current.yaw
      const spinPitch = reduce ? 0.42 : Math.sin(time / 6400) * 0.18 + turn.current.pitch
      if (locked && !hold.for) {
        hold.yaw = spinYaw
        hold.pitch = spinPitch
        hold.baseYaw = turn.current.yaw
        hold.basePitch = turn.current.pitch
      }
      hold.for = locked ?? ""
      const yaw = locked ? hold.yaw + (turn.current.yaw - hold.baseYaw) : spinYaw
      const orbitPitch = locked ? Math.max(-0.9, Math.min(0.9, hold.pitch + (turn.current.pitch - hold.basePitch))) : spinPitch
      flat += ((locked ? 1 : 0) - flat) * glide
      const pitch = orbitPitch + (-Math.PI / 2 - orbitPitch) * flat
      const at = new Map(seats.map((seat) => [seat.id, project(mixVec(seat, shownShape, nextShape, amount), yaw, pitch, flat)] as const))
      const origin = locked ? at.get(locked) : null
      iso += ((locked ? 1.65 : 1) - iso) * glide
      offsetX += ((origin ? CX - origin.x : 0) - offsetX) * glide
      offsetY += ((origin ? CY - origin.y : 0) - offsetY) * glide
      const camera = cameraRef.current
      const follow = reduce ? 1 : drag.active ? 1 : 0.18
      camera.zoom += (camera.target - camera.zoom) * follow
      camera.panX += (camera.targetX - camera.panX) * follow
      camera.panY += (camera.targetY - camera.panY) * follow
      const free = Boolean(locked) || flat > 0.02 || Math.abs(iso - 1) > 0.01 || Math.abs(offsetX) > 1 || Math.abs(offsetY) > 1
      for (const [id, point] of at) {
        const x = CX + (point.x - CX + offsetX) * iso
        const y = CY + (point.y - CY + offsetY) * iso
        const zx = CX + (x - CX) * camera.zoom + camera.panX
        const zy = CY + (y - CY) * camera.zoom + camera.panY
        at.set(id, {
          ...point,
          x: free ? zx : Math.min(W - 70, Math.max(70, zx)),
          y: free ? zy : Math.min(H - 80, Math.max(70, zy)),
        })
      }
      const near = new Set<string>()
      if (focus) {
        near.add(focus)
        for (const arc of arcs) {
          if (arc.a === focus) near.add(arc.b)
          if (arc.b === focus) near.add(arc.a)
        }
      }
      for (const seat of seats) {
        const point = at.get(seat.id)
        const element = nodeRefs.current.get(seat.id)
        if (!point || !element) continue
        const targetScale = locked === seat.id ? 1.28 : 1
        const scale = approach(scales, seat.id, targetScale, glide)
        element.setAttribute("transform", `translate(${point.x} ${point.y}) scale(${scale})`)
        placed.set(seat.id, { ...point, reach: (radiusOf(seat.role) + 16) * scale })
        const depth = flat > 0.65 ? 1 : point.z > 80 ? 0.72 : 1
        const targetOpacity = locked
          ? near.has(seat.id) ? 1 : 0.42
          : focus && !near.has(seat.id) ? 0.28 : depth
        element.style.opacity = String(approach(fades, seat.id, targetOpacity, glide))
      }
      arcs.forEach((arc, index) => {
        const a = at.get(arc.a)
        const b = at.get(arc.b)
        const seatA = byId.get(arc.a)
        const seatB = byId.get(arc.b)
        if (!a || !b || !seatA || !seatB) return
        const scaleOf = (id: string) => scales.get(id) ?? 1
        const d = curve(a, b, radiusOf(seatA.role) * scaleOf(arc.a), radiusOf(seatB.role) * scaleOf(arc.b), arc.bend * (1 - flat * 0.65))
        const path = edgeRefs.current.get(index)
        path?.setAttribute("d", d)
        flowRefs.current.get(index)?.setAttribute("d", d)
        const hot = !focus || arc.a === focus || arc.b === focus
        path?.setAttribute("data-active", hot && focus ? "true" : "false")
        const group = path?.parentElement
        if (group) group.style.opacity = String(approach(edgeFades, index, hot ? 1 : locked ? 0.3 : 0.16, glide))
      })
    }

    function tick(time: number) {
      if (!running) return
      paint(time)
      frame = requestAnimationFrame(tick)
    }

    function onDown(event: PointerEvent) {
      drag.active = true
      drag.moved = false
      drag.x = event.clientX
      drag.y = event.clientY
      drag.yaw = turn.current.yaw
      drag.pitch = turn.current.pitch
      drag.panX = cameraRef.current.panX
      drag.panY = cameraRef.current.panY
      boardRef.current?.setPointerCapture(event.pointerId)
    }
    function onMove(event: PointerEvent) {
      const here = local(event)
      hover.current = hit(here.x, here.y)
      if (boardRef.current) boardRef.current.style.cursor = hover.current ? "pointer" : "grab"
      if (!drag.active) return
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4) drag.moved = true
      if (focusRef.current) {
        const rect = boardRef.current?.getBoundingClientRect()
        const sx = rect?.width ? W / rect.width : 1
        const sy = rect?.height ? H / rect.height : 1
        const camera = cameraRef.current
        camera.panX = drag.panX + (event.clientX - drag.x) * sx
        camera.panY = drag.panY + (event.clientY - drag.y) * sy
        camera.targetX = camera.panX
        camera.targetY = camera.panY
      } else {
        // Drag follows the pointer. The projection turns the opposite way, so the deltas are negated.
        turn.current.yaw = drag.yaw - (event.clientX - drag.x) * 0.006
        turn.current.pitch = Math.max(-0.9, Math.min(0.9, drag.pitch - (event.clientY - drag.y) * 0.004))
      }
      if (boardRef.current) boardRef.current.style.cursor = "grabbing"
    }
    function onUp(event: PointerEvent) {
      const here = local(event)
      const id = hit(here.x, here.y)
      if (drag.active && !drag.moved) {
        const picked = id && cardsRef.current.has(id) ? id : null
        const selected = focusRef.current || openIdRef.current
        if (!picked || picked === "you" || picked === selected) {
          setOpenId(null)
          if (selected) onSelectRef.current?.(selected, "toggle")
        } else {
          setOpenId(picked)
          if (toolbarRef.current) onSelectRef.current?.(picked, "toggle")
        }
      }
      drag.active = false
      if (boardRef.current) boardRef.current.style.cursor = hover.current ? "pointer" : "grab"
    }
    function onWheel(event: WheelEvent) {
      event.preventDefault()
      const here = local(event)
      const camera = cameraRef.current
      const prev = camera.target
      const next = Math.min(3.2, Math.max(0.65, prev * Math.exp(-event.deltaY * 0.0014)))
      const scale = next / prev
      camera.targetX = here.x - CX - (here.x - CX - camera.targetX) * scale
      camera.targetY = here.y - CY - (here.y - CY - camera.targetY) * scale
      camera.target = next
    }
    function onLeave() {
      hover.current = null
      if (boardRef.current && !drag.active) boardRef.current.style.cursor = "grab"
    }

    const board = boardRef.current
    board?.addEventListener("pointerdown", onDown)
    board?.addEventListener("pointermove", onMove)
    board?.addEventListener("pointerup", onUp)
    board?.addEventListener("pointercancel", onUp)
    board?.addEventListener("pointerleave", onLeave)
    board?.addEventListener("wheel", onWheel, { passive: false })
    if (reduce) paint(0)
    else frame = requestAnimationFrame(tick)
    return () => {
      running = false
      cancelAnimationFrame(frame)
      board?.removeEventListener("pointerdown", onDown)
      board?.removeEventListener("pointermove", onMove)
      board?.removeEventListener("pointerup", onUp)
      board?.removeEventListener("pointercancel", onUp)
      board?.removeEventListener("pointerleave", onLeave)
      board?.removeEventListener("wheel", onWheel)
    }
  }, [built.arcs, built.seats])

  return (
    <section className="graph-stage" aria-label="Knowledge graph" data-sheet={open ? "true" : "false"}>
      <div className="graph-stage-board graph-canvas">
        <div className="graph-grid pointer-events-none absolute inset-0" aria-hidden />
        {toolbar ? (
          <div className="graph-toolbar">
            <label className="graph-search">
              <Search aria-hidden />
              <input
                aria-label="Find someone on the map"
                placeholder="Find someone"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setQuery("")
                    event.currentTarget.blur()
                    event.stopPropagation()
                  } else if (event.key === "Enter") {
                    event.preventDefault()
                    const exact = hits.find((seat) => seat.name.toLowerCase() === query.trim().toLowerCase())
                    const pick = exact ?? hits[0]
                    if (query.trim() && pick) {
                      chooseSeat(pick.id)
                      event.currentTarget.blur()
                    }
                  }
                }}
              />
              {query ? <button type="button" aria-label="Clear search" className="graph-search-clear" onClick={() => setQuery("")}><X aria-hidden /></button> : null}
              {needle ? (
                <ul className="graph-search-menu" role="listbox" aria-label="People on the map">
                  {hits.length ? hits.slice(0, 6).map((seat) => {
                    const profile = cards.get(seat.id)
                    const detail = profile?.line && profile.line !== seat.line ? profile.line : seat.line
                    return (
                      <li key={seat.id}>
                        <button type="button" role="option" onMouseDown={(event) => { event.preventDefault(); chooseSeat(seat.id) }}>
                          {seat.name}
                          {detail ? <span>{detail}</span> : null}
                        </button>
                      </li>
                    )
                  }) : <li className="graph-search-empty">No one on this graph</li>}
                </ul>
              ) : null}
            </label>
          </div>
        ) : null}
        <svg ref={boardRef} viewBox={`0 0 ${W} ${H}`} className="graph-live absolute inset-0 h-full w-full" role="group" aria-label="Network graph">
          {built.arcs.map((arc, index) => (
            <g key={`${arc.a}-${arc.b}`} className="graph-edge-group" pointerEvents="none">
              <path
                ref={(node) => {
                  if (node) edgeRefs.current.set(index, node)
                  else edgeRefs.current.delete(index)
                }}
                className="graph-edge"
                data-tone={arc.tone}
                fill="none"
              />
              {arc.tone === "progress" ? (
                <path
                  ref={(node) => {
                    if (node) flowRefs.current.set(index, node)
                    else flowRefs.current.delete(index)
                  }}
                  className="graph-flow"
                  fill="none"
                />
              ) : null}
            </g>
          ))}
          {built.seats.map((seat, index) => {
            const radius = radiusOf(seat.role)
            const hue = hueOf(seat.name)
            return (
              <g
                key={seat.id}
                ref={(element) => {
                  if (element) nodeRefs.current.set(seat.id, element)
                  else nodeRefs.current.delete(seat.id)
                }}
                className="graph-node"
                data-role={seat.role === "you" ? "you" : "target"}
                transform={`translate(${px(CX + seat.shapes[0].x)} ${px(CY + seat.shapes[0].y)})`}
                pointerEvents="none"
              >
                <g className="node-body" style={{ animationDelay: `${40 + index * 14}ms` }}>
                  {seat.role === "you" ? <circle className="you-pulse" r={radius + 3} /> : <circle className="node-halo" data-tone={seat.tone} r={radius + 4} fill="none" />}
                  <circle className="node-disc" r={radius + 0.5} cy={2.5} fill="#17171c" opacity={0.08} />
                  <circle className="node-disc" r={radius} fill="#fff" stroke="#ebebe8" />
                  <circle
                    className="node-disc"
                    r={radius - 4.5}
                    style={seat.role === "you" ? { fill: "#5b4bff" } : { fill: `oklch(0.955 0.03 ${hue})`, stroke: `oklch(0.88 0.04 ${hue} / 0.55)`, strokeWidth: 1 }}
                  />
                  <text textAnchor="middle" y={seat.role === "you" ? 5.5 : 4.5} fontSize={seat.role === "you" ? 15 : 11.5} fontWeight={600} letterSpacing="-0.02em" style={{ fill: seat.role === "you" ? "#fff" : `oklch(0.46 0.11 ${hue})` }}>
                    {initialsOf(seat.name)}
                  </text>
                  {seat.role !== "you" && cards.get(seat.id)?.tone === "attention" ? (
                    <g transform={`translate(${radius * 0.72} ${-radius * 0.72})`}>
                      <title>Needs you</title>
                      <circle className="node-ping" r={6} />
                      <circle r={5} fill="#e8890c" stroke="#fff" strokeWidth={1.75} />
                    </g>
                  ) : null}
                  <text className="graph-label" textAnchor="middle" y={radius + 18} fontSize={12} fontWeight={600} fill="#17171c">{clip(seat.name, 18)}</text>
                  <text className="graph-label" textAnchor="middle" y={radius + 32} fontSize={10.5} fill="#6c6c75">{seat.line}</text>
                </g>
              </g>
            )
          })}
        </svg>
        <div className="graph-zoom">
          <button type="button" className="graph-zoom-btn" aria-label="Zoom in" onClick={() => zoomBy(1.2)}><Plus /></button>
          <button type="button" className="graph-zoom-btn" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}><Minus /></button>
        </div>
        {rendered && open ? (
          <MapSheet
            node={open}
            shown={shown}
            counts={counts}
            compact={toolbar}
            onClose={() => setOpenId(null)}
            onGo={(id) => {
              if (!cards.has(id)) return
              setOpenId(id)
              onSelectRef.current?.(id)
            }}
            onView={() => router.push(open.self ? "/inbox?view=stan" : `/people?person=${encodeURIComponent(open.id)}`)}
          />
        ) : null}
      </div>
      {onExpand || href ? (
        <div className="graph-stage-foot">
          {onExpand ? (
            <button type="button" className="graph-cue" onClick={onExpand}>{label}</button>
          ) : (
            <Link href={href ?? "/connect"} className="graph-cue">{label}</Link>
          )}
        </div>
      ) : null}
    </section>
  )
}
