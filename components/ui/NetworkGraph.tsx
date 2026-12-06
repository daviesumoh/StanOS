"use client"

import { useRouter } from "next/navigation"
import { profileLink } from "@/lib/account/profile-link"
import React, { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { GraphEdge, GraphNode } from "@/components/ui/graph-data"
import { ChevronDown, MousePointer2 } from "lucide-react"
import { Avatar, hueOf, initialsOf } from "@/components/ui/workspace"

const VIEW_W = 960
const VIEW_H = 820
type Point = { id: string; x: number; y: number }

const MIN_ZOOM = 0.45
const MAX_ZOOM = 2.8

export function NetworkGraph({ nodes, edges, selected }: { nodes: GraphNode[]; edges: GraphEdge[]; selected?: string }) {
  const router = useRouter()
  const [points, setPoints] = useState<Point[]>(() => nodes.map(({ id, x, y }) => ({ id, x, y })))
  const [openId, setOpenId] = useState<string | null>(selected && nodes.some((node) => node.id === selected) ? selected : null)
  const pointsRef = useRef(points)
  const hoverRef = useRef<string | null>(null)
  const openRef = useRef<string | null>(null)
  const nodeRefs = useRef(new Map<string, SVGGElement>())
  const edgeRefs = useRef(new Map<string, { path: SVGPathElement; label: SVGGElement }>())
  openRef.current = openId
  const [rendered, setRendered] = useState(false)
  const [shown, setShown] = useState(false)
  const drag = useRef<{ id: string; x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null)
  const skipClick = useRef(false)
  const board = useRef<SVGSVGElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const zoomLabel = useRef<HTMLButtonElement>(null)
  const camera = useRef({ x: 0, y: 0, k: 1 })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pan = useRef<{ id: number; x: number; y: number; cx: number; cy: number } | null>(null)
  const pinch = useRef<{ dist: number; k: number } | null>(null)
  const anim = useRef(0)

  function paint() {
    const { x, y, k } = camera.current
    if (world.current) world.current.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${k})`
    if (zoomLabel.current) zoomLabel.current.textContent = `${Math.round(k * 100)}%`
  }

  function writeEdge(edge: GraphEdge, index: number) {
    const record = edgeRefs.current.get(`${edge.a}-${edge.b}`)
    if (!record?.path || !record.label) return 0
    const from = at(edge.a)
    const to = at(edge.b)
    const bend = curve(from, to, radius(edge.a), radius(edge.b), index % 2 === 0 ? 42 : -42)
    record.path.setAttribute("d", bend.d)
    record.label.setAttribute("transform", `translate(${bend.lx} ${bend.ly})`)
    return Math.hypot(to.x - from.x, to.y - from.y)
  }

  function movePoint(id: string, x: number, y: number) {
    const point = pointsRef.current.find((item) => item.id === id)
    if (!point) return
    point.x = x
    point.y = y
    nodeRefs.current.get(id)?.setAttribute("transform", `translate(${x} ${y})`)
    edges.forEach((edge, index) => {
      if (edge.a === id || edge.b === id) writeEdge(edge, index)
    })
  }

  function applyFocus(id: string | null) {
    const near = new Set<string>()
    if (id) {
      near.add(id)
      for (const edge of edges) {
        if (edge.a === id) near.add(edge.b)
        if (edge.b === id) near.add(edge.a)
      }
    }
    for (const [nodeId, element] of nodeRefs.current) {
      element.style.opacity = id !== null && !near.has(nodeId) ? "0.28" : "1"
    }
    edges.forEach((edge, index) => {
      const record = edgeRefs.current.get(`${edge.a}-${edge.b}`)
      if (!record) return
      const active = Boolean(id) && near.has(edge.a) && near.has(edge.b)
      const quiet = Boolean(id) && !active
      record.path.parentElement?.style.setProperty("opacity", quiet ? "0.18" : "1")
      record.path.setAttribute("stroke", active ? "#5B4BFF" : "#C9C2F5")
      record.path.setAttribute("stroke-width", active ? "1.75" : "1.25")
      const span = writeEdge(edge, index) ?? 0
      if (record.label) record.label.style.display = active && span > 280 ? "" : "none"
    })
  }

  function stopAnim() {
    cancelAnimationFrame(anim.current)
  }

  function zoomAt(clientX: number, clientY: number, next: number) {
    const rect = viewport.current?.getBoundingClientRect()
    if (!rect) return
    const { x, y, k } = camera.current
    const k2 = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next))
    const px = clientX - rect.left
    const py = clientY - rect.top
    const wx = (px - x) / k
    const wy = (py - y) / k
    camera.current = { k: k2, x: px - wx * k2, y: py - wy * k2 }
    paint()
  }

  function glideTo(next: { x: number; y: number; k: number }) {
    stopAnim()
    const start = { ...camera.current }
    const t0 = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / 240)
      const e = 1 - (1 - t) ** 3
      camera.current = {
        x: start.x + (next.x - start.x) * e,
        y: start.y + (next.y - start.y) * e,
        k: start.k + (next.k - start.k) * e,
      }
      paint()
      if (t < 1) anim.current = requestAnimationFrame(step)
    }
    anim.current = requestAnimationFrame(step)
  }

  function zoomBy(factor: number) {
    const rect = viewport.current?.getBoundingClientRect()
    if (!rect) return
    const { x, y, k } = camera.current
    const k2 = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k * factor))
    const px = rect.width / 2
    const py = rect.height / 2
    const wx = (px - x) / k
    const wy = (py - y) / k
    glideTo({ k: k2, x: px - wx * k2, y: py - wy * k2 })
  }

  useEffect(() => {
    paint()
    const node = viewport.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      stopAnim()
      const trackpad = event.ctrlKey
      const factor = trackpad ? Math.exp(-event.deltaY * 0.01) : event.deltaY < 0 ? 1.07 : 1 / 1.07
      zoomAt(event.clientX, event.clientY, camera.current.k * factor)
    }
    node.addEventListener("wheel", onWheel, { passive: false })
    return () => {
      node.removeEventListener("wheel", onWheel)
      cancelAnimationFrame(anim.current)
    }
  }, [])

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

  useLayoutEffect(() => {
    paint()
    edges.forEach((edge, index) => writeEdge(edge, index))
    for (const point of pointsRef.current) {
      nodeRefs.current.get(point.id)?.setAttribute("transform", `translate(${point.x} ${point.y})`)
    }
    applyFocus(hoverRef.current ?? openId)
  })

  function at(id: string) {
    return pointsRef.current.find((point) => point.id === id) ?? { id, x: 0, y: 0 }
  }

  function local(event: React.PointerEvent) {
    const rect = board.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return {
      x: ((event.clientX - rect.left) / rect.width) * VIEW_W,
      y: ((event.clientY - rect.top) / rect.height) * VIEW_H,
    }
  }

  const open = nodes.find((node) => node.id === openId) ?? null

  return (
    <section className="relative min-w-0 flex-1 overflow-hidden bg-[#F7F7F5]">
      <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
        <defs>
          <radialGradient id="wash" cx="48%" cy="48%" r="58%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#F7F7F5" />
          </radialGradient>
          <pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.8" fill="#DCDCD7" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#wash)" />
        <rect width="100%" height="100%" fill="url(#dots)" />
      </svg>
      <div className="pointer-events-none absolute left-4 top-4 z-10">
        <details className="group pointer-events-auto rounded-lg bg-white px-2.5 py-1.5 text-[12px] text-mute shadow-[var(--shadow-raised)]">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 font-medium text-ink-soft [&::-webkit-details-marker]:hidden">
            <MousePointer2 className="size-3.5 text-faint" aria-hidden />
            Map controls
            <ChevronDown className="size-3.5 text-faint transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <p className="mb-1 mt-1.5 max-w-[26ch] leading-[1.55]">Drag to move. Scroll or pinch to zoom. Select a person to see the connection evidence.</p>
        </details>
      </div>
      <div
        ref={viewport}
        className="absolute inset-0 cursor-grab touch-none data-[panning=true]:cursor-grabbing"
        onPointerDown={(event) => {
          if ((event.target as Element).closest(".graph-node")) return
          stopAnim()
          try {
            viewport.current?.setPointerCapture(event.pointerId)
          } catch {
            // Capture needs a real pointer. Panning still follows the move events.
          }
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
          if (pointers.current.size >= 2) {
            pan.current = null
            const [a, b] = [...pointers.current.values()]
            pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, k: camera.current.k }
            return
          }
          pan.current = { id: event.pointerId, x: event.clientX, y: event.clientY, cx: camera.current.x, cy: camera.current.y }
          viewport.current?.setAttribute("data-panning", "true")
        }}
        onPointerMove={(event) => {
          if (!pointers.current.has(event.pointerId)) return
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
          if (pointers.current.size >= 2 && pinch.current) {
            const [a, b] = [...pointers.current.values()]
            const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1
            zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinch.current.k * (dist / pinch.current.dist))
            return
          }
          if (!pan.current || pan.current.id !== event.pointerId) return
          camera.current.x = pan.current.cx + (event.clientX - pan.current.x)
          camera.current.y = pan.current.cy + (event.clientY - pan.current.y)
          paint()
        }}
        onPointerUp={(event) => {
          pointers.current.delete(event.pointerId)
          if (pan.current?.id === event.pointerId) pan.current = null
          if (pointers.current.size < 2) pinch.current = null
          if (pointers.current.size === 0) viewport.current?.removeAttribute("data-panning")
        }}
        onPointerCancel={(event) => {
          pointers.current.delete(event.pointerId)
          pan.current = null
          pinch.current = null
          viewport.current?.removeAttribute("data-panning")
        }}
      >
        <div ref={world} className="h-full w-full origin-top-left">
        <svg
          ref={board}
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="xMidYMid slice"
          className="h-full w-full overflow-visible"
          onPointerMove={(event) => {
            if (!drag.current) return
            const here = local(event)
            if (Math.hypot(here.x - drag.current.x, here.y - drag.current.y) > 5) drag.current.moved = true
            if (!drag.current.moved) return
            movePoint(
              drag.current.id,
              Math.min(VIEW_W - 70, Math.max(70, here.x + drag.current.ox)),
              Math.min(VIEW_H - 70, Math.max(70, here.y + drag.current.oy)),
            )
          }}
          onPointerUp={() => {
            skipClick.current = Boolean(drag.current?.moved)
            if (drag.current?.moved) setPoints(pointsRef.current.map((point) => ({ ...point })))
            drag.current = null
          }}
        >
          {edges.map((edge, index) => {
            const from = at(edge.a)
            const to = at(edge.b)
            const bend = curve(from, to, radius(edge.a), radius(edge.b), index % 2 === 0 ? 42 : -42)
            return (
              <g key={`${edge.a}-${edge.b}`} className="graph-edge-group">
                <path
                  ref={(node) => {
                    const current = edgeRefs.current.get(`${edge.a}-${edge.b}`)
                    if (node && current) edgeRefs.current.set(`${edge.a}-${edge.b}`, { ...current, path: node })
                    else if (node) edgeRefs.current.set(`${edge.a}-${edge.b}`, { path: node, label: current?.label as SVGGElement })
                    else edgeRefs.current.delete(`${edge.a}-${edge.b}`)
                  }}
                  d={bend.d}
                  fill="none"
                  pathLength={1}
                  strokeDasharray={1}
                  stroke="#C9C2F5"
                  strokeWidth={1.25}
                  strokeLinecap="round"
                  className="graph-edge"
                  style={{ animationDelay: `${index * 18}ms` }}
                />
                <g
                  ref={(node) => {
                    const current = edgeRefs.current.get(`${edge.a}-${edge.b}`)
                    if (node && current?.path) edgeRefs.current.set(`${edge.a}-${edge.b}`, { path: current.path, label: node })
                    else if (node) edgeRefs.current.set(`${edge.a}-${edge.b}`, { path: current?.path as SVGPathElement, label: node })
                  }}
                  transform={`translate(${bend.lx} ${bend.ly})`}
                  display="none"
                >
                  <rect x={-58} y={-11} width="116" height="22" rx="11" fill="#FFFFFF" stroke="#E5E5E1" />
                  <text y={4} textAnchor="middle" fontSize="10" fontWeight="500" fill="#3A3A42">
                    {edge.label}
                  </text>
                </g>
              </g>
            )
          })}
          {nodes.map((node) => {
            const point = at(node.id)
            const selected = openId === node.id
            const r = radius(node.id)
            return (
              <g
                key={node.id}
                ref={(element) => {
                  if (element) nodeRefs.current.set(node.id, element)
                  else nodeRefs.current.delete(node.id)
                }}
                className="graph-node"
                transform={`translate(${point.x} ${point.y})`}
                role="button"
                tabIndex={0}
                aria-label={node.name}
                aria-pressed={selected}
                style={{ cursor: "pointer" }}
                onPointerDown={(event) => {
                  event.stopPropagation()
                  const here = local(event)
                  const origin = at(node.id)
                  drag.current = { id: node.id, x: here.x, y: here.y, ox: origin.x - here.x, oy: origin.y - here.y, moved: false }
                  event.currentTarget.setPointerCapture(event.pointerId)
                }}
                onClick={() => {
                  if (skipClick.current) {
                    skipClick.current = false
                    return
                  }
                  setOpenId(node.id)
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault()
                    setOpenId(node.id)
                  }
                }}
                onPointerEnter={() => {
                  hoverRef.current = node.id
                  applyFocus(node.id)
                }}
                onPointerLeave={() => {
                  if (hoverRef.current !== node.id) return
                  hoverRef.current = null
                  applyFocus(openRef.current)
                }}
              >
                {selected ? <circle r={r + 7} fill="#5B4BFF" opacity="0.1" /> : null}
                <circle className="node-disc" r={r + 1} cy={3} fill="#17171C" opacity="0.07" />
                <circle className="node-disc" r={r} fill="#FFFFFF" stroke={selected ? "#5B4BFF" : "#EBEBE8"} strokeWidth={selected ? 1.5 : 1} />
                <circle
                  className="node-disc"
                  r={r - 5}
                  style={node.self
                    ? { fill: "#5B4BFF" }
                    : { fill: `oklch(0.955 0.03 ${hueOf(node.name)})`, stroke: `oklch(0.88 0.04 ${hueOf(node.name)} / 0.55)`, strokeWidth: 1 }}
                />
                <text
                  textAnchor="middle"
                  y="4.5"
                  fontSize={node.self ? 15 : 13}
                  fontWeight="600"
                  letterSpacing="-0.02em"
                  style={{ fill: node.self ? "#FFFFFF" : `oklch(0.46 0.11 ${hueOf(node.name)})` }}
                >
                  {initialsOf(node.name)}
                </text>
                <text y={r + 18} textAnchor="middle" fontSize="12" fontWeight="600" fill="#17171C">
                  {node.name}
                </text>
                <text y={r + 32} textAnchor="middle" fontSize="10.5" fill="#6C6C75">
                  {node.line}
                </text>
              </g>
            )
          })}
        </svg>
        </div>
      </div>
      <ZoomBar
        label={zoomLabel}
        onIn={() => zoomBy(1.25)}
        onOut={() => zoomBy(1 / 1.25)}
        onReset={() => glideTo({ x: 0, y: 0, k: 1 })}
      />
      {rendered && open ? (
        <Profile node={open} shown={shown} onClose={() => setOpenId(null)} onOpenThread={() => router.push(open.self ? "/inbox?view=stan" : `/people?person=${encodeURIComponent(open.id)}`)} />
      ) : null}
    </section>
  )
}

function ZoomBar({
  label,
  onIn,
  onOut,
  onReset,
}: {
  label: React.RefObject<HTMLButtonElement | null>
  onIn: () => void
  onOut: () => void
  onReset: () => void
}) {
  return (
    <div className="absolute bottom-4 left-4 z-10 flex items-center gap-0.5 rounded-lg bg-white p-1 shadow-[var(--shadow-float)]">
      <button type="button" aria-label="Zoom out" className="pressable h-7 w-7 rounded-md text-[15px] text-ink-soft hover:bg-[var(--hover)]" onClick={onOut}>
        −
      </button>
      <button ref={label} type="button" aria-label="Reset zoom" className="pressable tnum h-7 min-w-12 rounded-md px-2 text-[12px] font-medium text-mute hover:bg-[var(--hover)]" onClick={onReset}>
        100%
      </button>
      <button type="button" aria-label="Zoom in" className="pressable h-7 w-7 rounded-md text-[15px] text-ink-soft hover:bg-[var(--hover)]" onClick={onIn}>
        +
      </button>
    </div>
  )
}

function radius(id: string) {
  return id === "you" ? 36 : 28
}

function curve(from: Point, to: Point, r1: number, r2: number, bend: number) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const x1 = from.x + ux * (r1 + 10)
  const y1 = from.y + uy * (r1 + 10)
  const x2 = to.x - ux * (r2 + 10)
  const y2 = to.y - uy * (r2 + 10)
  const cx = (x1 + x2) / 2 - uy * bend
  const cy = (y1 + y2) / 2 + ux * bend
  return {
    d: `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`,
    lx: 0.25 * x1 + 0.5 * cx + 0.25 * x2,
    ly: 0.25 * y1 + 0.5 * cy + 0.25 * y2,
  }
}

function Profile({
  node,
  shown,
  onClose,
  onOpenThread,
}: {
  node: GraphNode
  shown: boolean
  onClose: () => void
  onOpenThread: () => void
}) {
  const profile = profileLink(node.platform, node.handle)

  return (
    <aside
      data-open={shown ? "true" : "false"}
      className="profile-sheet absolute right-4 top-4 z-20 w-[288px] max-w-[calc(100%-32px)] rounded-xl bg-white shadow-[var(--shadow-float)]"
    >
      <div className="flex flex-col items-center px-4 pb-4 pt-3">
        <div className="flex w-full items-center justify-between">
          <button type="button" aria-label="Close profile" className="pressable flex h-7 w-7 items-center justify-center rounded-md text-[17px] leading-none text-mute hover:bg-[var(--hover)] hover:text-ink" onClick={onClose}>
            ×
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenThread}>
            {node.self ? "Text StanOS" : "View person"}
          </button>
        </div>
        <span className="mt-2"><Avatar name={node.name} size={56} /></span>
        <h2 className="mt-3 text-[16px] font-semibold tracking-[-0.015em]">{node.name}</h2>
        <p className="mt-0.5 px-3 text-center text-[12px] leading-5 text-mute">{node.about}</p>
        {node.audience ? <p className="mt-2 text-[12px] text-mute">{node.audience}</p> : null}
        {node.take ? <div className="mt-4 w-full rounded-lg bg-[#f7f7f5] p-3">
          <p className="text-[11px] font-medium text-faint">Connection evidence</p>
          <p className="mt-1 text-[12px] leading-[1.55] text-ink-soft">{node.take}</p>
        </div> : null}
        {profile ? (
          <a href={profile} target="_blank" rel="noopener noreferrer" className="chip mt-3">
            <PlatformIcon platform={node.platform} />
            {node.handle ? `@${node.handle}` : node.platform}
          </a>
        ) : (
          <p className="chip mt-3">
            <PlatformIcon platform={node.platform} />
            {node.handle ? `@${node.handle}` : node.platform}
          </p>
        )}
      </div>
    </aside>
  )
}

function PlatformIcon({ platform }: { platform: string }) {
  const common = "h-4 w-4 text-mute"
  if (platform === "X") {
    return (
      <svg viewBox="0 0 24 24" className={common} aria-hidden>
        <path fill="currentColor" d="M14.7 10.3 22 2h-2.2l-6.3 7.2L8.2 2H2l7.7 11L2 22h2.2l6.8-7.8L15.6 22H22l-7.3-11.7Zm-2.4 2.8-.8-1.1L5 3.5h2.4l5 7.1.8 1.1 6.6 9.3h-2.4l-5.1-7.9Z" />
      </svg>
    )
  }
  if (platform === "LinkedIn") {
    return (
      <svg viewBox="0 0 24 24" className={common} aria-hidden>
        <path fill="currentColor" d="M4.7 3.3A2.2 2.2 0 1 0 4.7 7.7 2.2 2.2 0 0 0 4.7 3.3ZM3 9h3.4v12H3V9Zm5.6 0H12v1.6h.1c.5-.9 1.6-1.8 3.4-1.8 3.6 0 4.3 2.4 4.3 5.5V21H16.4v-5.3c0-1.3 0-2.9-1.8-2.9s-2 1.4-2 2.8V21H8.6V9Z" />
      </svg>
    )
  }
  if (platform === "Instagram") {
    return (
      <svg viewBox="0 0 24 24" className={common} aria-hidden>
        <path fill="currentColor" d="M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5Zm0 2a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3V8a3 3 0 0 0-3-3H8Zm9.2 1.3a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4ZM12 8.2A3.8 3.8 0 1 1 8.2 12 3.8 3.8 0 0 1 12 8.2Zm0 2A1.8 1.8 0 1 0 13.8 12 1.8 1.8 0 0 0 12 10.2Z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" className={common} aria-hidden>
      <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  )
}
