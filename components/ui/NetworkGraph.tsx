"use client"

import { useRouter } from "next/navigation"
import React, { useEffect, useRef, useState } from "react"
import { graphEdges, graphNodes, type GraphNode } from "@/components/ui/graph-data"

const VIEW_W = 960
const VIEW_H = 820
type Point = { id: string; x: number; y: number }

export function NetworkGraph() {
  const router = useRouter()
  const [points, setPoints] = useState<Point[]>(() => graphNodes.map(({ id, x, y }) => ({ id, x, y })))
  const [hover, setHover] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [rendered, setRendered] = useState(false)
  const [shown, setShown] = useState(false)
  const drag = useRef<{ id: string; x: number; y: number; ox: number; oy: number; moved: boolean } | null>(null)
  const skipClick = useRef(false)
  const board = useRef<SVGSVGElement>(null)

  useEffect(() => {
    if (openId) {
      setRendered(true)
      const frame = requestAnimationFrame(() => setShown(true))
      return () => cancelAnimationFrame(frame)
    }
    setShown(false)
    const timer = window.setTimeout(() => setRendered(false), 420)
    return () => window.clearTimeout(timer)
  }, [openId])

  const focus = hover ?? openId
  const near = new Set<string>()
  if (focus) {
    near.add(focus)
    for (const edge of graphEdges) {
      if (edge.a === focus) near.add(edge.b)
      if (edge.b === focus) near.add(edge.a)
    }
  }

  function at(id: string) {
    return points.find((point) => point.id === id) ?? { id, x: 0, y: 0 }
  }

  function local(event: React.PointerEvent) {
    const rect = board.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return {
      x: ((event.clientX - rect.left) / rect.width) * VIEW_W,
      y: ((event.clientY - rect.top) / rect.height) * VIEW_H,
    }
  }

  const open = graphNodes.find((node) => node.id === openId) ?? null

  return (
    <section className="relative min-w-0 flex-1 overflow-hidden bg-page">
      <div className="pointer-events-none absolute left-6 top-5 z-10">
        <p className="text-[15px] font-semibold tracking-[-0.02em]">Your network</p>
        <p className="text-[12px] text-mute">{graphNodes.length} people you can reach</p>
      </div>
      <div className="absolute inset-0">
        <svg
          ref={board}
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="xMidYMid slice"
          className="h-full w-full"
          onPointerMove={(event) => {
            if (!drag.current) return
            const here = local(event)
            if (Math.hypot(here.x - drag.current.x, here.y - drag.current.y) > 5) drag.current.moved = true
            if (!drag.current.moved) return
            const id = drag.current.id
            const ox = drag.current.ox
            const oy = drag.current.oy
            setPoints((current) =>
              current.map((point) =>
                point.id === id
                  ? {
                      id,
                      x: Math.min(VIEW_W - 70, Math.max(70, here.x + ox)),
                      y: Math.min(VIEW_H - 70, Math.max(70, here.y + oy)),
                    }
                  : point,
              ),
            )
          }}
          onPointerUp={() => {
            skipClick.current = Boolean(drag.current?.moved)
            drag.current = null
          }}
        >
          <defs>
            <radialGradient id="wash" cx="48%" cy="48%" r="58%">
              <stop offset="0%" stopColor="#F7F4FD" />
              <stop offset="100%" stopColor="#E6E0F6" />
            </radialGradient>
            <pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="0.8" fill="#DDD6F0" />
            </pattern>
            <filter id="nodeShadow" x="-50%" y="-50%" width="200%" height="200%">
              <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#1B1730" floodOpacity="0.12" />
            </filter>
          </defs>
          <rect width={VIEW_W} height={VIEW_H} fill="url(#wash)" />
          <rect width={VIEW_W} height={VIEW_H} fill="url(#dots)" />
          {graphEdges.map((edge, index) => {
            const from = at(edge.a)
            const to = at(edge.b)
            const active = Boolean(focus) && near.has(edge.a) && near.has(edge.b)
            const quiet = Boolean(focus) && !active
            const bend = curve(from, to, radius(edge.a), radius(edge.b), index % 2 === 0 ? 42 : -42)
            const span = Math.hypot(to.x - from.x, to.y - from.y)
            return (
              <g key={`${edge.a}-${edge.b}`} opacity={quiet ? 0.18 : 1} className="graph-dim">
                <path
                  d={bend.d}
                  fill="none"
                  pathLength={1}
                  strokeDasharray={1}
                  stroke={active ? "#5B4BFF" : "#C9C2F5"}
                  strokeWidth={active ? 1.75 : 1.25}
                  strokeLinecap="round"
                  className="graph-edge"
                  style={{ animationDelay: `${index * 60}ms` }}
                />
                {active && span > 280 ? (
                  <g>
                    <rect x={bend.lx - 58} y={bend.ly - 11} width="116" height="22" rx="11" fill="#FFFFFF" stroke="#DDD6F0" />
                    <text x={bend.lx} y={bend.ly + 4} textAnchor="middle" fontSize="10" fontWeight="500" fill="#3D3858">
                      {edge.label}
                    </text>
                  </g>
                ) : null}
              </g>
            )
          })}
          {graphNodes.map((node) => {
            const point = at(node.id)
            const dim = focus !== null && !near.has(node.id)
            const selected = openId === node.id
            const r = radius(node.id)
            return (
              <g
                key={node.id}
                className="graph-node"
                transform={`translate(${point.x} ${point.y})`}
                opacity={dim ? 0.28 : 1}
                role="button"
                tabIndex={0}
                aria-label={node.name}
                aria-pressed={selected}
                style={{ cursor: "pointer" }}
                onPointerDown={(event) => {
                  const here = local(event)
                  drag.current = { id: node.id, x: here.x, y: here.y, ox: point.x - here.x, oy: point.y - here.y, moved: false }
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
                onPointerEnter={() => setHover(node.id)}
                onPointerLeave={() => setHover((current) => (current === node.id ? null : current))}
              >
                {selected ? <circle r={r + 7} fill={node.tone} opacity="0.12" /> : null}
                <circle className="node-disc" r={r} fill="#FFFFFF" filter="url(#nodeShadow)" />
                <circle className="node-disc" r={r - 7} fill={node.tone} />
                {node.id === "rohan" ? <circle r={r + 3} fill="none" stroke="#5B4BFF" strokeWidth="1.5" /> : null}
                <text textAnchor="middle" y="4" fontSize="13" fontWeight="600" fill="#FFFFFF">
                  {node.name.slice(0, 1)}
                </text>
                <text y={r + 18} textAnchor="middle" fontSize="12" fontWeight="600" fill="#1B1730">
                  {node.name}
                </text>
                <text y={r + 32} textAnchor="middle" fontSize="10" fill="#6E6888">
                  {node.line}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
      {rendered && open ? (
        <Profile node={open} shown={shown} onClose={() => setOpenId(null)} onPick={setOpenId} onOpenThread={() => router.push("/inbox")} />
      ) : null}
    </section>
  )
}

function radius(id: string) {
  return id === "rohan" ? 36 : 28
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
  onPick,
  onOpenThread,
}: {
  node: GraphNode
  shown: boolean
  onClose: () => void
  onPick: (id: string) => void
  onOpenThread: () => void
}) {
  return (
    <aside
      data-open={shown ? "true" : "false"}
      className="profile-sheet absolute inset-y-3 right-3 z-20 flex w-[320px] max-w-[calc(100%-24px)] flex-col rounded-[28px] border border-line bg-white shadow-[0_18px_50px_rgba(27,23,48,0.08)]"
    >
      <div className="flex items-center justify-between px-5 pt-4">
        <p className="text-[11px] font-medium text-faint">Profile</p>
        <button type="button" className="pressable rounded-full px-2 py-1 text-[12px] text-mute" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="px-5 pt-3">
        <span
          className="flex h-[72px] w-[72px] items-center justify-center rounded-full text-[24px] font-semibold text-white shadow-[0_8px_20px_rgba(28,28,30,0.12)]"
          style={{ background: node.tone }}
        >
          {node.name.slice(0, 1)}
        </span>
        <h2 className="mt-4 text-[22px] font-semibold tracking-[-0.03em]">{node.name}</h2>
        <p className="text-[13px] text-mute">{node.line}</p>
        <p className="mt-3 inline-flex rounded-full bg-stage px-2.5 py-1 text-[11px] font-medium text-ink-soft">{node.strength}</p>
      </div>
      <p className="px-5 pt-4 text-[13px] leading-6">{node.take}</p>
      <div className="px-5 pt-5">
        <p className="text-[11px] text-faint">How you reach them</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {node.path.map((name, index) => {
            const match = graphNodes.find((item) => item.name === name)
            return (
              <React.Fragment key={name}>
                {index > 0 ? <span className="text-teal-soft">→</span> : null}
                <button type="button" className="pressable rounded-full border border-line bg-white px-2.5 py-1 text-[12px] font-medium" onClick={() => match && onPick(match.id)}>
                  {name}
                </button>
              </React.Fragment>
            )
          })}
        </div>
      </div>
      <div className="mt-auto px-5 py-5">
        <button type="button" className="pressable w-full rounded-full bg-imessage py-2.5 text-[13px] font-semibold text-white" onClick={onOpenThread}>
          {node.action}
        </button>
      </div>
    </aside>
  )
}
