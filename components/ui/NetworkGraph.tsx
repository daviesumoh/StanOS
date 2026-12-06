"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import React, { useEffect, useLayoutEffect, useRef, useState } from "react"
import { ArrowUpRight, Maximize, MapPin, Minus, Plus, Search, X } from "lucide-react"
import { profileLink } from "@/lib/account/profile-link"
import { GRAPH_H, GRAPH_W, RINGS, YOU, type GraphEdge, type GraphModel, type GraphNode, type Tone } from "@/components/ui/graph-data"
import { Avatar, StatusBadge, hueOf, initialsOf } from "@/components/ui/workspace"

type Point = { x: number; y: number }
type EdgeRecord = { path?: SVGPathElement; flow?: SVGPathElement; label?: SVGGElement }
type Filter = "all" | Tone

const MIN_ZOOM = 0.3
const MAX_ZOOM = 2.8
const SHEET_W = 312
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "attention", label: "Needs you" },
  { id: "progress", label: "In progress" },
  { id: "done", label: "Connected" },
  { id: "closed", label: "Closed" },
]
const TONE_LABEL: Record<Tone, string> = { attention: "Needs you", progress: "In progress", done: "Connected", closed: "Closed" }
const TONE_DOT: Record<Tone, string> = { attention: "#e8890c", progress: "#5b4bff", done: "#22a06b", closed: "#b4b4bb" }

const edgeKey = (edge: GraphEdge) => `${edge.a}>${edge.b}`
const radiusOf = (node: GraphNode) => (node.role === "you" ? 38 : node.role === "connector" ? 27 : 24)
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

export function NetworkGraph({ nodes, edges, counts, selected, showSheet = true, focus, onSelect }: {
  nodes: GraphNode[]
  edges: GraphEdge[]
  counts: GraphModel["counts"]
  selected?: string
  /** The StanOS rail is the side panel, so the person sheet stays closed. */
  showSheet?: boolean
  /** Ask or search asked the map to isolate this person. `token` changes on every request. */
  focus?: { id: string; token: number } | null
  onSelect?: (id: string) => void
}) {
  const router = useRouter()
  const [openId, setOpenId] = useState<string | null>(selected && nodes.some((node) => node.id === selected) ? selected : null)
  const [filter, setFilter] = useState<Filter>("all")
  const [query, setQuery] = useState("")
  const [rendered, setRendered] = useState(false)
  const [shown, setShown] = useState(false)

  const points = useRef(new Map<string, Point>())
  for (const node of nodes) if (!points.current.has(node.id)) points.current.set(node.id, { x: node.x, y: node.y })
  const byId = new Map(nodes.map((node) => [node.id, node]))

  const hoverRef = useRef<string | null>(null)
  const isolateRef = useRef<string | null>(null)
  const openRef = useRef<string | null>(openId)
  const filterRef = useRef<Filter>(filter)
  const queryRef = useRef(query)
  openRef.current = openId
  filterRef.current = filter
  queryRef.current = query

  const nodeRefs = useRef(new Map<string, SVGGElement>())
  const edgeRefs = useRef(new Map<string, EdgeRecord>())
  const drag = useRef<{ id: string; x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null)
  const skipClick = useRef(false)
  const board = useRef<SVGSVGElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const zoomLabel = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const camera = useRef({ x: 0, y: 0, k: 1 })
  const pointers = useRef(new Map<number, Point>())
  const pan = useRef<{ id: number; x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null)
  const pinch = useRef<{ dist: number; k: number } | null>(null)
  const anim = useRef(0)
  const touched = useRef(false)

  const at = (id: string) => points.current.get(id) ?? { x: GRAPH_W / 2, y: GRAPH_H / 2 }
  const open = openId ? byId.get(openId) ?? null : null

  function paint() {
    const { x, y, k } = camera.current
    if (world.current) world.current.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${k})`
    if (grid.current) {
      grid.current.style.backgroundSize = `${24 * k}px ${24 * k}px`
      grid.current.style.backgroundPosition = `${x}px ${y}px`
    }
    if (zoomLabel.current) zoomLabel.current.textContent = `${Math.round(k * 100)}%`
    viewport.current?.setAttribute("data-far", k < 0.7 ? "true" : "false")
  }

  function writeEdge(edge: GraphEdge, index: number) {
    const record = edgeRefs.current.get(edgeKey(edge))
    if (!record?.path) return
    const from = at(edge.a)
    const to = at(edge.b)
    const bend = curve(from, to, radiusOf(byId.get(edge.a) as GraphNode), radiusOf(byId.get(edge.b) as GraphNode), edge.kind === "ask" ? 0 : index % 2 === 0 ? 22 : -22)
    record.path.setAttribute("d", bend.d)
    record.flow?.setAttribute("d", bend.d)
    record.label?.setAttribute("transform", `translate(${bend.lx} ${bend.ly})`)
  }

  function movePoint(id: string, x: number, y: number) {
    const point = points.current.get(id)
    if (!point) return
    point.x = x
    point.y = y
    nodeRefs.current.get(id)?.setAttribute("transform", `translate(${x} ${y})`)
    edges.forEach((edge, index) => {
      if (edge.a === id || edge.b === id) writeEdge(edge, index)
    })
  }

  /** One pass sets every node and edge from the three things that dim the map: focus, the filter, and the search. */
  function applyView() {
    const id = hoverRef.current ?? openRef.current
    const near = new Set<string>()
    if (id) {
      near.add(id)
      for (const edge of edges) {
        if (edge.a === id) near.add(edge.b)
        if (edge.b === id) near.add(edge.a)
      }
    }
    const active = filterRef.current
    const matches = (edge: GraphEdge) => active === "all" || edge.tones.includes(active)
    const visible = new Set<string>([YOU])
    for (const edge of edges) if (matches(edge)) { visible.add(edge.a); visible.add(edge.b) }
    const needle = queryRef.current.trim().toLowerCase()
    const hits = needle ? new Set(nodes.filter((node) => !node.self && `${node.name} ${node.line} ${node.city}`.toLowerCase().includes(needle)).map((node) => node.id)) : null

    for (const [nodeId, element] of nodeRefs.current) {
      const shownNode = visible.has(nodeId)
      const dim = hits ? !hits.has(nodeId) && nodeId !== YOU : false
      const faded = isolateRef.current && !near.has(nodeId) ? "0.06" : id && !near.has(nodeId) ? "0.3" : "1"
      element.style.opacity = !shownNode ? "0.07" : dim ? "0.22" : faded
      element.style.pointerEvents = shownNode ? "" : "none"
    }
    edges.forEach((edge) => {
      const record = edgeRefs.current.get(edgeKey(edge))
      if (!record?.path) return
      const focused = Boolean(id) && (edge.a === id || edge.b === id)
      const group = record.path.parentElement
      const hit = hits ? hits.has(edge.a) || hits.has(edge.b) : true
      group?.style.setProperty("opacity", !matches(edge) ? "0.05" : !hit ? "0.15" : id && !focused ? "0.14" : "1")
      record.path.setAttribute("data-active", focused ? "true" : "false")
      if (record.label) record.label.style.display = focused ? "" : "none"
    })
  }

  function applyAll() {
    paint()
    edges.forEach((edge, index) => writeEdge(edge, index))
    for (const [id, point] of points.current) nodeRefs.current.get(id)?.setAttribute("transform", `translate(${point.x} ${point.y})`)
    applyView()
  }

  function stopAnim() {
    cancelAnimationFrame(anim.current)
  }

  function moveCamera(next: { x: number; y: number; k: number }, animate: boolean) {
    stopAnim()
    if (!animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      camera.current = next
      paint()
      return
    }
    const start = { ...camera.current }
    const t0 = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / 280)
      const e = 1 - (1 - t) ** 3
      camera.current = { x: start.x + (next.x - start.x) * e, y: start.y + (next.y - start.y) * e, k: start.k + (next.k - start.k) * e }
      paint()
      if (t < 1) anim.current = requestAnimationFrame(step)
    }
    anim.current = requestAnimationFrame(step)
  }

  function fit(animate: boolean) {
    isolateRef.current = null
    const rect = viewport.current?.getBoundingClientRect()
    if (!rect?.width || !rect.height) return
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const point of points.current.values()) {
      minX = Math.min(minX, point.x)
      maxX = Math.max(maxX, point.x)
      minY = Math.min(minY, point.y)
      maxY = Math.max(maxY, point.y)
    }
    // Leave room for the toolbar and the dock, which wrap and grow on narrow screens.
    const padX = 96
    const padTop = (toolbar.current?.offsetHeight ?? 34) + 12 + 44
    const padBottom = (dock.current?.offsetHeight ?? 34) + 12 + 40
    const width = maxX - minX + padX * 2
    const height = maxY - minY + padTop + padBottom
    const k = clamp(Math.min(rect.width / width, rect.height / height), MIN_ZOOM, 1.15)
    moveCamera({ k, x: (rect.width - width * k) / 2 - (minX - padX) * k, y: (rect.height - height * k) / 2 - (minY - padTop) * k }, animate)
  }

  function centerOn(id: string, animate: boolean, zoom = 0.9) {
    const rect = viewport.current?.getBoundingClientRect()
    const point = points.current.get(id)
    if (!rect || !point) return
    const k = clamp(Math.max(camera.current.k, zoom), MIN_ZOOM, MAX_ZOOM)
    // The sheet is a side panel from 768px up (see .graph-sheet), and a bottom sheet below that.
    const wide = showSheet && window.matchMedia("(min-width: 768px)").matches
    const room = rect.width - (wide ? SHEET_W + 24 : 0)
    const down = showSheet && !wide ? rect.height * 0.3 : 0
    moveCamera({ k, x: room / 2 - point.x * k, y: (rect.height - down) / 2 - point.y * k }, animate)
  }

  function zoomAt(clientX: number, clientY: number, next: number) {
    const rect = viewport.current?.getBoundingClientRect()
    if (!rect) return
    const { x, y, k } = camera.current
    const k2 = clamp(next, MIN_ZOOM, MAX_ZOOM)
    const px = clientX - rect.left
    const py = clientY - rect.top
    const wx = (px - x) / k
    const wy = (py - y) / k
    camera.current = { k: k2, x: px - wx * k2, y: py - wy * k2 }
    paint()
  }

  function zoomBy(factor: number) {
    const rect = viewport.current?.getBoundingClientRect()
    if (!rect) return
    touched.current = true
    const { x, y, k } = camera.current
    const k2 = clamp(k * factor, MIN_ZOOM, MAX_ZOOM)
    const px = rect.width / 2
    const py = rect.height / 2
    moveCamera({ k: k2, x: px - ((px - x) / k) * k2, y: py - ((py - y) / k) * k2 }, true)
  }

  function choose(id: string, zoom = 1.2) {
    hoverRef.current = null
    isolateRef.current = id
    setOpenId(id)
    touched.current = true
    centerOn(id, true, zoom)
    onSelect?.(id)
  }

  useEffect(() => {
    const node = viewport.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      stopAnim()
      touched.current = true
      const factor = event.ctrlKey ? Math.exp(-event.deltaY * 0.01) : event.deltaY < 0 ? 1.07 : 1 / 1.07
      zoomAt(event.clientX, event.clientY, camera.current.k * factor)
    }
    node.addEventListener("wheel", onWheel, { passive: false })
    const observer = new ResizeObserver(() => {
      if (!touched.current) fit(false)
    })
    observer.observe(node)
    return () => {
      node.removeEventListener("wheel", onWheel)
      observer.disconnect()
      cancelAnimationFrame(anim.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // "/" jumps to search, Escape closes the sheet.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return
      if (event.key === "/") {
        event.preventDefault()
        searchRef.current?.focus()
      } else if (event.key === "Escape" && openRef.current) setOpenId(null)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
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

  // Frame the whole map once the canvas has a size; if someone arrived from a profile, land on that person.
  useLayoutEffect(() => {
    fit(false)
    if (selected && points.current.has(selected)) centerOn(selected, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!focus?.id || !points.current.has(focus.id)) return
    hoverRef.current = null
    isolateRef.current = focus.id
    setOpenId(focus.id)
    touched.current = true
    centerOn(focus.id, true, 1.65)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.token])

  useLayoutEffect(() => {
    applyAll()
  })

  function local(event: React.PointerEvent) {
    const rect = board.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return { x: ((event.clientX - rect.left) / rect.width) * GRAPH_W, y: ((event.clientY - rect.top) / rect.height) * GRAPH_H }
  }

  // Names come first (a name starting with the text, then containing it), then people who match on role, company or city.
  const needle = query.trim().toLowerCase()
  const nameRank = (node: GraphNode) => (node.name.toLowerCase().startsWith(needle) || node.name.toLowerCase().split(/\s+/).some((part) => part.startsWith(needle)) ? 0 : node.name.toLowerCase().includes(needle) ? 1 : 2)
  const hits = needle
    ? nodes.filter((node) => !node.self && `${node.name} ${node.line} ${node.city}`.toLowerCase().includes(needle)).sort((a, b) => nameRank(a) - nameRank(b))
    : []

  return (
    <section className="graph-canvas relative min-w-0 flex-1 overflow-hidden bg-[#f7f7f5]" data-sheet={showSheet && open ? "true" : "false"}>
      <div ref={grid} className="graph-grid pointer-events-none absolute inset-0" aria-hidden />
      <div
        ref={viewport}
        className="absolute inset-0 cursor-grab touch-none data-[panning=true]:cursor-grabbing"
        onPointerDown={(event) => {
          if ((event.target as Element).closest(".graph-node")) return
          stopAnim()
          touched.current = true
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
          pan.current = { id: event.pointerId, x: event.clientX, y: event.clientY, cx: camera.current.x, cy: camera.current.y, moved: false }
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
          if (Math.hypot(event.clientX - pan.current.x, event.clientY - pan.current.y) > 4) pan.current.moved = true
          camera.current.x = pan.current.cx + (event.clientX - pan.current.x)
          camera.current.y = pan.current.cy + (event.clientY - pan.current.y)
          paint()
        }}
        onPointerUp={(event) => {
          pointers.current.delete(event.pointerId)
          // A tap on empty canvas dismisses the sheet.
          if (pan.current?.id === event.pointerId && !pan.current.moved && openRef.current) setOpenId(null)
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
        <div ref={world} className="absolute left-0 top-0 origin-top-left will-change-transform" style={{ width: GRAPH_W, height: GRAPH_H }}>
          <svg
            ref={board}
            width={GRAPH_W}
            height={GRAPH_H}
            viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`}
            className="block overflow-visible"
            role="group"
            aria-label="Introduction map"
            onPointerMove={(event) => {
              if (!drag.current) return
              const here = local(event)
              if (Math.hypot(here.x - drag.current.x, here.y - drag.current.y) > 5) drag.current.moved = true
              if (!drag.current.moved) return
              movePoint(drag.current.id, clamp(here.x + drag.current.ox, 50, GRAPH_W - 50), clamp(here.y + drag.current.oy, 50, GRAPH_H - 50))
            }}
            onPointerUp={() => {
              skipClick.current = Boolean(drag.current?.moved)
              drag.current = null
            }}
          >
            <defs>
              <radialGradient id="graph-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
                <stop offset="70%" stopColor="#ffffff" stopOpacity="0.5" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx={GRAPH_W / 2} cy={GRAPH_H / 2} r={470} fill="url(#graph-glow)" />
            {RINGS.map((r) => <circle key={r} className="graph-orbit" cx={GRAPH_W / 2} cy={GRAPH_H / 2} r={r} />)}

            {edges.map((edge, index) => {
              const key = edgeKey(edge)
              const record = () => {
                let current = edgeRefs.current.get(key)
                if (!current) {
                  current = {}
                  edgeRefs.current.set(key, current)
                }
                return current
              }
              const width = Math.max(72, edge.label.length * 5.9 + 24)
              return (
                <g key={key} className="graph-edge-group" style={{ animationDelay: `${120 + index * 16}ms` }}>
                  <path ref={(node) => { record().path = node ?? undefined }} className="graph-edge" data-tone={edge.tone} fill="none" />
                  {edge.tone === "progress" ? <path ref={(node) => { record().flow = node ?? undefined }} className="graph-flow" fill="none" /> : null}
                  <g ref={(node) => { record().label = node ?? undefined }} display="none" pointerEvents="none">
                    <rect x={-width / 2} y={-11} width={width} height={22} rx={11} fill="#fff" stroke="#e5e5e1" />
                    <circle cx={-width / 2 + 11} cy={0} r={3} fill={TONE_DOT[edge.tone]} />
                    <text x={6} y={3.8} textAnchor="middle" fontSize="10.5" fontWeight="500" fill="#3a3a42">{edge.label}</text>
                  </g>
                </g>
              )
            })}

            {nodes.map((node, index) => {
              const point = at(node.id)
              const isOpen = openId === node.id
              const r = radiusOf(node)
              const hue = hueOf(node.name)
              return (
                <g
                  key={node.id}
                  ref={(element) => {
                    if (element) nodeRefs.current.set(node.id, element)
                    else nodeRefs.current.delete(node.id)
                  }}
                  className="graph-node"
                  data-role={node.role}
                  transform={`translate(${point.x} ${point.y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={node.self ? `${node.name} (you)` : `${node.name}${node.status ? `, ${node.status}` : ""}`}
                  aria-pressed={isOpen}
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
                    choose(node.id)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      choose(node.id)
                    }
                  }}
                  onPointerEnter={() => {
                    hoverRef.current = node.id
                    applyView()
                  }}
                  onPointerLeave={() => {
                    if (hoverRef.current !== node.id) return
                    hoverRef.current = null
                    applyView()
                  }}
                >
                  <g className="node-body" style={{ animationDelay: `${40 + index * 14}ms` }}>
                    <circle r={r + 12} fill="transparent" />
                    <circle className="node-focus" r={r + 9} fill="none" />
                    {isOpen ? <circle className="node-select" r={r + 8} /> : null}
                    {node.self ? <circle className="you-pulse" r={r + 3} /> : <circle className="node-halo" data-tone={node.tone} r={r + 4} fill="none" />}
                    <circle className="node-disc" r={r + 0.5} cy={2.5} fill="#17171c" opacity={0.08} />
                    <circle className="node-disc" r={r} fill="#fff" stroke="#ebebe8" />
                    <circle
                      className="node-disc"
                      r={r - 4.5}
                      style={node.self ? { fill: "#5b4bff" } : { fill: `oklch(0.955 0.03 ${hue})`, stroke: `oklch(0.88 0.04 ${hue} / 0.55)`, strokeWidth: 1 }}
                    />
                    <text textAnchor="middle" y={node.self ? 5.5 : 4.5} fontSize={node.self ? 16 : 12.5} fontWeight={600} letterSpacing="-0.02em" style={{ fill: node.self ? "#fff" : `oklch(0.46 0.11 ${hue})` }}>
                      {initialsOf(node.name)}
                    </text>
                    {node.tone === "attention" && !node.self ? (
                      <g transform={`translate(${r * 0.74} ${-r * 0.74})`}>
                        <title>Needs you</title>
                        <circle className="node-ping" r={6} />
                        <circle r={5} fill="#e8890c" stroke="#fff" strokeWidth={1.75} />
                      </g>
                    ) : null}
                    <text className="graph-label" textAnchor="middle" y={r + 18} fontSize={12} fontWeight={600} fill="#17171c">{node.name}</text>
                    <text className="graph-label" textAnchor="middle" y={r + 32} fontSize={10.5} fill="#6c6c75">{node.self ? "You" : clip(node.line, 26)}</text>
                  </g>
                </g>
              )
            })}
          </svg>
        </div>
      </div>

      <div ref={toolbar} className="graph-toolbar">
        <label className="graph-search">
          <Search aria-hidden />
          <input
            ref={searchRef}
            aria-label="Find someone on the map"
            placeholder="Find someone"
            value={query}
            onChange={(event) => {
              const value = event.target.value
              setQuery(value)
              const exact = nodes.find((node) => !node.self && node.name.toLowerCase() === value.trim().toLowerCase())
              if (exact) choose(exact.id, 1.65)
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setQuery("")
                event.currentTarget.blur()
              } else if (event.key === "Enter" && hits[0]) {
                choose(hits[0].id, 1.65)
                setQuery("")
                event.currentTarget.blur()
              }
            }}
          />
          {query ? <button type="button" aria-label="Clear search" className="graph-search-clear" onClick={() => setQuery("")}><X aria-hidden /></button> : <kbd className="kbd max-md:hidden" aria-hidden>/</kbd>}
          {needle && hits.length ? (
            <ul className="graph-search-menu" role="listbox" aria-label="People on the map">
              {hits.slice(0, 6).map((node) => (
                <li key={node.id}>
                  <button
                    type="button"
                    role="option"
                    onMouseDown={(event) => {
                      event.preventDefault()
                      choose(node.id, 1.65)
                      setQuery("")
                    }}
                  >
                    {node.name}
                    {node.line ? <span>{node.line}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </label>
        <div role="group" aria-label="Show routes" className="graph-filters">
          {FILTERS.map((item) => (
            <button key={item.id} type="button" className="graph-filter" aria-pressed={filter === item.id} data-tone={item.id === "all" ? undefined : item.id} onClick={() => setFilter(item.id)}>
              {item.id === "all" ? null : <span className="status-dot" />}
              {item.label}
              <span className="graph-filter-count tnum">{counts[item.id]}</span>
            </button>
          ))}
        </div>
        {query ? <p className="graph-hint" role="status">{hits.length ? `${hits.length} ${hits.length === 1 ? "match" : "matches"}. Press Enter to open the first.` : "No one on the map matches that."}</p> : null}
      </div>

      <div ref={dock} className="graph-dock">
        <div className="graph-zoom" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" className="graph-zoom-btn" onClick={() => zoomBy(1 / 1.25)}><Minus aria-hidden /></button>
          <button ref={zoomLabel} type="button" aria-label="Reset zoom" className="graph-zoom-label tnum" onClick={() => { touched.current = true; moveCamera({ ...camera.current, k: 1 }, true) }}>100%</button>
          <button type="button" aria-label="Zoom in" className="graph-zoom-btn" onClick={() => zoomBy(1.25)}><Plus aria-hidden /></button>
          <span className="graph-zoom-rule" aria-hidden />
          <button type="button" aria-label="Fit map to screen" title="Fit to screen" className="graph-zoom-btn" onClick={() => { touched.current = false; fit(true) }}><Maximize aria-hidden /></button>
        </div>
        <Legend />
      </div>

      {showSheet && rendered && open ? (
        <MapSheet
          node={open}
          shown={shown}
          counts={counts}
          onClose={() => setOpenId(null)}
          onGo={choose}
          onView={() => router.push(open.self ? "/inbox?view=stan" : `/people?person=${encodeURIComponent(open.id)}`)}
        />
      ) : null}
    </section>
  )
}

function Legend() {
  return (
    <div className="graph-legend max-md:hidden" aria-label="Map key">
      <span className="graph-legend-item"><span className="graph-legend-ring" data-tone="attention" />Needs you</span>
      <span className="graph-legend-item"><span className="graph-legend-ring" data-tone="progress" />In progress</span>
      <span className="graph-legend-item"><span className="graph-legend-ring" data-tone="done" />Connected</span>
      <span className="graph-legend-item"><span className="graph-legend-ring" data-tone="closed" />Closed</span>
      <span className="graph-legend-sep max-xl:hidden" aria-hidden />
      <span className="graph-legend-item text-faint max-xl:hidden">Inner ring asks, outer ring meets</span>
    </div>
  )
}

export function MapSheet({ node, shown, counts, onClose, onGo, onView, compact = false, connections = [] }: {
  node: GraphNode
  shown: boolean
  counts: GraphModel["counts"]
  onClose: () => void
  onGo: (id: string) => void
  onView: () => void
  /** A short card on the living graph, instead of the full-height sheet. */
  compact?: boolean
  connections?: { id: string; name: string }[]
}) {
  const profile = profileLink(node.platform, node.handle)
  const handle = node.handle ? node.handle.replace(/^@/, "") : ""
  const via = node.route.find((step) => step.id !== YOU && step.id !== node.id)
  if (compact && !node.self) {
    return (
      <aside data-open={shown ? "true" : "false"} aria-label={node.name} className="graph-card">
        <button type="button" aria-label="Close" className="icon-btn graph-card-close" onClick={onClose}><X aria-hidden /></button>
        <div className="graph-card-top">
          <Avatar name={node.name} size={36} />
          <div className="graph-card-copy">
            <h2 className="graph-card-name">{node.name}</h2>
            <p className="graph-card-role">{node.line || node.about || "On your graph"}</p>
          </div>
        </div>
        {via ? <p className="graph-card-via">Through <button type="button" className="font-medium text-ink" onClick={() => onGo(via.id)}>{via.name}</button></p> : null}
        {connections.length ? (
          <div className="graph-card-links">
            {connections.slice(0, 8).map((person) => (
              <button key={person.id} type="button" onClick={() => onGo(person.id)}>{person.name}</button>
            ))}
          </div>
        ) : null}
        {node.take ? <p className="graph-card-why">{node.take}</p> : null}
        <button type="button" className="graph-card-link" onClick={onView}>View person</button>
      </aside>
    )
  }
  // A connector with no introduction of their own is summarised, not given an alert-coloured status.
  const summary = node.role === "connector" && node.status.startsWith("Can introduce")
  return (
    <aside data-open={shown ? "true" : "false"} aria-label={`${node.name} on the map`} className="profile-sheet graph-sheet">
      <div className="graph-sheet-head">
        <span className="graph-sheet-kicker">{node.self ? "Your map" : node.role === "connector" ? "Can introduce you" : node.status ? "Introduction" : "Profile"}</span>
        <button type="button" aria-label="Close" className="icon-btn -mr-1.5" onClick={onClose}><X aria-hidden /></button>
      </div>
      <div className="graph-sheet-body">
        <div className="flex items-center gap-3">
          {node.self ? <span className="graph-you-avatar">{initialsOf(node.name)}</span> : <Avatar name={node.name} size={48} />}
          <div className="min-w-0">
            <h2 className="graph-sheet-name">{node.name}</h2>
            <p className="graph-sheet-line">{node.self ? "Everyone StanOS is working on for you" : node.about || "In an introduction"}</p>
          </div>
        </div>

        {node.self ? (
          <ul className="graph-stats">
            {(["attention", "progress", "done", "closed"] as const).map((tone) => (
              <li key={tone}><span className="status-dot" style={{ background: TONE_DOT[tone] }} />{TONE_LABEL[tone]}<span className="tnum ml-auto font-medium text-ink">{counts[tone]}</span></li>
            ))}
          </ul>
        ) : (
          <>
            <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
              {node.status ? summary ? <span className="chip">{node.status}</span> : <StatusBadge tone={node.tone}>{node.status}</StatusBadge> : null}
              {node.city ? <span className="chip"><MapPin aria-hidden />{node.city}</span> : null}
              {profile ? (
                <a href={profile} target="_blank" rel="noopener noreferrer" className="chip">{node.platform} @{handle}<ArrowUpRight aria-hidden /></a>
              ) : handle ? <span className="chip">{node.platform} @{handle}</span> : null}
            </div>

            {node.route.length > 1 ? (
              <section className="graph-sheet-section">
                <h3>Route</h3>
                <ol className="graph-route">
                  {node.route.map((step, index) => (
                    <li key={`${step.id}-${index}`}>
                      <button type="button" onClick={() => onGo(step.id)} disabled={step.id === node.id}>
                        {step.id === YOU ? <span className="graph-you-dot">{initialsOf(step.name)}</span> : <Avatar name={step.name} size={22} />}
                        <span className="min-w-0 truncate">{step.id === YOU ? "You" : step.name}</span>
                        {step.id === node.id ? <span className="graph-route-here">Here</span> : null}
                      </button>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}

            {node.take ? (
              <section className="graph-sheet-section">
                <h3>Why this route</h3>
                <p className="graph-sheet-text">{node.take}</p>
              </section>
            ) : null}

            {node.audience ? <p className="graph-sheet-text mt-3">{node.audience}</p> : null}

            {node.reach.length ? (
              <section className="graph-sheet-section">
                <h3>Can introduce you to</h3>
                <ul className="graph-reach">
                  {node.reach.map((person) => (
                    <li key={person.id}>
                      <button type="button" onClick={() => onGo(person.id)}>
                        <Avatar name={person.name} size={22} />
                        <span className="min-w-0 flex-1 truncate">{person.name}</span>
                        <span className="status-dot" style={{ background: TONE_DOT[person.tone] }} title={TONE_LABEL[person.tone]} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </div>
      <div className="graph-sheet-foot">
        <button type="button" className="btn btn-primary w-full" style={{ height: 34 }} onClick={onView}>{node.self ? "Text StanOS" : "View person"}</button>
      </div>
    </aside>
  )
}

function clip(text: string, max: number) {
  const characters = Array.from(text)
  return characters.length > max ? `${characters.slice(0, max - 1).join("")}…` : text
}

function curve(from: Point, to: Point, r1: number, r2: number, bend: number) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const x1 = from.x + ux * (r1 + 8)
  const y1 = from.y + uy * (r1 + 8)
  const x2 = to.x - ux * (r2 + 8)
  const y2 = to.y - uy * (r2 + 8)
  const cx = (x1 + x2) / 2 - uy * bend
  const cy = (y1 + y2) / 2 + ux * bend
  return {
    d: `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`,
    lx: 0.25 * x1 + 0.5 * cx + 0.25 * x2,
    ly: 0.25 * y1 + 0.5 * cy + 0.25 * y2,
  }
}
