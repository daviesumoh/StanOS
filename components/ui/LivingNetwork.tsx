"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowRight, Minus, Plus, Search, X } from "lucide-react"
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
const SPREAD = 1.55
const HOME_YAW = 0.4
const HOME_PITCH = 0.22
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
  at: Vec
}

type Arc = { a: string; b: string; tone: Tone; bend: number }

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** Same digits on the server and the client, so hydration does not fight the last float bit. */
function px(value: number) {
  return Math.round(value * 100) / 100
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
  const seats: Seat[] = shown.map((node, order) => {
    const golden = order * Math.PI * (3 - Math.sqrt(5))
    const gy = shown.length < 2 ? 0 : 1 - (order / (shown.length - 1)) * 2
    const gr = Math.sqrt(Math.max(0, 1 - gy * gy))
    const at: Vec = node.role === "you"
      ? { x: 0, y: 0, z: 40 }
      : { x: Math.cos(golden) * gr * 310, y: gy * 270, z: Math.sin(golden) * gr * 310 }
    return { id: node.id, name: node.name, line: node.line, role: node.role, tone: node.tone, at }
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
  return { x: CX + x1 * SPREAD, y: CY + y2 * SPREAD, s: 1 + (shaped - 1) * persp, z: z2 * persp }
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
  const turn = useRef({ yaw: HOME_YAW, pitch: HOME_PITCH })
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
    const drag = { active: false, x: 0, y: 0, yaw: 0, pitch: 0, panX: 0, panY: 0, moved: false, hit: null as string | null }
    const placed = new Map<string, Flat & { reach: number }>()
    const hold: { for: string; yaw: number; pitch: number; baseYaw: number; basePitch: number } = { for: "", yaw: 0, pitch: 0, baseYaw: 0, basePitch: 0 }
    const fades = new Map<string, number>()
    const edgeFades = new Map<number, number>()
    const scales = new Map<string, number>()
    let flat = 0
    let iso = 1
    let offsetX = 0
    let offsetY = 0
    let lastTime = 0

    function local(event: { clientX: number; clientY: number }) {
      const rect = boardRef.current?.getBoundingClientRect()
      if (!rect?.width || !rect.height) return { x: 0, y: 0 }
      // The viewBox is fitted inside the element, not stretched across it.
      const scale = Math.min(rect.width / 1040, rect.height / 960)
      const padX = (rect.width - 1040 * scale) / 2
      const padY = (rect.height - 960 * scale) / 2
      return { x: (event.clientX - rect.left - padX) / scale + 40, y: (event.clientY - rect.top - padY) / scale + 20 }
    }

    function hit(x: number, y: number) {
      let best: { id: string; d: number } | null = null
      for (const [id, point] of placed) {
        const dx = x - point.x
        const dy = y - point.y
        const disc = Math.hypot(dx, dy) <= point.reach
        const label = Math.abs(dx) <= 78 && dy >= 0 && dy <= point.reach + 30
        if (!disc && !label) continue
        const d = Math.hypot(dx, dy)
        if (!best || d < best.d) best = { id, d }
      }
      return best?.id ?? null
    }

    function paint(time: number) {
      const locked = focusRef.current
      const focus = locked || hover.current
      const glide = reduce ? 1 : 0.14
      if (!lastTime) lastTime = time
      const dt = Math.min(32, Math.max(0, time - lastTime))
      lastTime = time
      if (!reduce && !drag.active && !locked) turn.current.yaw += dt * 0.00008
      if (locked && !hold.for) {
        hold.yaw = turn.current.yaw
        hold.pitch = turn.current.pitch
        hold.baseYaw = turn.current.yaw
        hold.basePitch = turn.current.pitch
      }
      hold.for = locked ?? ""
      const yaw = locked ? hold.yaw + (turn.current.yaw - hold.baseYaw) : turn.current.yaw
      const orbitPitch = locked ? hold.pitch + (turn.current.pitch - hold.basePitch) : turn.current.pitch
      flat += (0 - flat) * glide
      const pitch = orbitPitch + (-Math.PI / 2 - orbitPitch) * flat
      const at = new Map(seats.map((seat) => [seat.id, project(seat.at, yaw, pitch, flat)] as const))
      if (!locked && !drag.active) {
        const anchorId = seats.find((seat) => seat.role === "you")?.id
        const anchor = anchorId ? at.get(anchorId) : null
        if (anchor) {
          const dx = CX - anchor.x
          const dy = CY - anchor.y
          for (const [id, point] of at) at.set(id, { ...point, x: point.x + dx, y: point.y + dy })
        }
      }
      const origin = locked ? at.get(locked) : null
      if (!drag.active) {
        iso += ((locked ? 1.65 : 1) - iso) * glide
        offsetX += ((origin ? CX - origin.x : 0) - offsetX) * glide
        offsetY += ((origin ? CY - origin.y : 0) - offsetY) * glide
      }
      const camera = cameraRef.current
      const follow = reduce ? 1 : drag.active ? 1 : 0.18
      camera.targetX = 0
      camera.targetY = 0
      camera.zoom += (camera.target - camera.zoom) * follow
      camera.panX += (camera.targetX - camera.panX) * follow
      camera.panY += (camera.targetY - camera.panY) * follow
      const free = true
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
        const linked = locked ? near.has(seat.id) : false
        const targetScale = locked === seat.id ? 1.34 : linked ? 1.12 : 1
        const scale = approach(scales, seat.id, targetScale, glide)
        element.setAttribute("transform", `translate(${point.x} ${point.y}) scale(${scale})`)
        placed.set(seat.id, { ...point, reach: (radiusOf(seat.role) + 16) * scale })
        const depth = flat > 0.65 ? 1 : point.z > 80 ? 0.72 : 1
        const targetOpacity = locked
          ? near.has(seat.id) ? 1 : 0.14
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
        if (group) group.style.opacity = String(approach(edgeFades, index, hot ? 1 : locked ? 0.05 : 0.2, glide))
      })
    }

    function tick(time: number) {
      if (!running) return
      paint(time)
      frame = requestAnimationFrame(tick)
    }

    function onDown(event: PointerEvent) {
      const here = local(event)
      drag.active = true
      drag.moved = false
      drag.hit = hit(here.x, here.y)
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
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 6) drag.moved = true
      const hereBox = local({ clientX: drag.x, clientY: drag.y })
      const radius = 310 * SPREAD
      // Grab the surface: the point under the pointer moves with the pointer.
      turn.current.yaw = drag.yaw + (here.x - hereBox.x) / radius
      turn.current.pitch = Math.max(-1.15, Math.min(1.15, drag.pitch + (here.y - hereBox.y) / radius))
      paint(performance.now())
      if (boardRef.current) boardRef.current.style.cursor = "grabbing"
    }
    function onUp(event: PointerEvent) {
      if (!drag.active) return
      const moved = drag.moved
      const picked = drag.hit && drag.hit !== "you" ? drag.hit : null
      drag.active = false
      drag.hit = null
      if (!moved) {
        const selected = focusRef.current || openIdRef.current
        if (!picked || picked === selected) {
          setOpenId(null)
          if (selected) onSelectRef.current?.(selected, "toggle")
        } else {
          setOpenId(cardsRef.current.has(picked) ? picked : null)
          onSelectRef.current?.(picked, "select")
        }
      }
      const here = local(event)
      hover.current = hit(here.x, here.y)
      if (boardRef.current) boardRef.current.style.cursor = hover.current ? "pointer" : "grab"
    }
    function onWheel(event: WheelEvent) {
      event.preventDefault()
      const camera = cameraRef.current
      camera.target = Math.min(3.2, Math.max(0.65, camera.target * Math.exp(-event.deltaY * 0.0014)))
      camera.targetX = 0
      camera.targetY = 0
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
        <svg ref={boardRef} viewBox="40 20 1040 960" className="graph-live absolute inset-0 h-full w-full" role="group" aria-label="Network graph">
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
            const home = project(seat.at, HOME_YAW, HOME_PITCH, 0)
            return (
              <g
                key={seat.id}
                ref={(element) => {
                  if (element) nodeRefs.current.set(seat.id, element)
                  else nodeRefs.current.delete(seat.id)
                }}
                className="graph-node"
                data-role={seat.role === "you" ? "you" : "target"}
                transform={`translate(${px(home.x)} ${px(home.y)})`}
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
                  <text className="graph-label" textAnchor="middle" y={radius + 32} fontSize={10.5} fill="#6c6c75">{clip(seat.line.split("·")[0]?.trim() || seat.line, 26)}</text>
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
            connections={built.arcs.flatMap((arc) => {
              const other = arc.a === open.id ? arc.b : arc.b === open.id ? arc.a : ""
              if (!other || other === "you") return []
              const seat = built.seats.find((item) => item.id === other)
              return seat ? [{ id: seat.id, name: seat.name }] : []
            })}
            onClose={() => {
              setOpenId(null)
              const selected = focusRef.current
              if (selected) onSelectRef.current?.(selected, "toggle")
            }}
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
            <button type="button" className="btn btn-primary graph-cue" onClick={onExpand}>
              <span>{label}</span><ArrowRight aria-hidden="true" />
            </button>
          ) : (
            <Link href={href ?? "/connect"} className="btn btn-primary graph-cue">
              <span>{label}</span><ArrowRight aria-hidden="true" />
            </Link>
          )}
        </div>
      ) : null}
    </section>
  )
}
