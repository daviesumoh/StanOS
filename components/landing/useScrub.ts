"use client"

import { useLayoutEffect, type RefObject } from "react"
import { useMotionValue, type MotionValue } from "framer-motion"

type Edge = "start" | "end"

export function useScrub(
  section: RefObject<HTMLElement | null>,
  offset: readonly [Edge, Edge, Edge, Edge] = ["start", "start", "end", "end"],
): MotionValue<number> {
  const progress = useMotionValue(0)

  useLayoutEffect(() => {
    const target = section.current
    if (!target) return

    const root = nearestScroller(target)

    let top = 0
    let height = 0
    const measure = () => {
      const reading = readScroll(root)
      top = reading.element ? topWithin(target, reading.element) : documentTop(target)
      height = target.offsetHeight
    }
    const update = () => {
      const reading = readScroll(root)
      const from = scrollFor(offset[0], offset[1], top, height, reading.view)
      const to = scrollFor(offset[2], offset[3], top, height, reading.view)
      const range = to - from
      const next = range === 0 ? 0 : (reading.scrollTop - from) / range
      progress.set(Math.min(1, Math.max(0, next)))
    }

    measure()
    update()
    const onResize = () => {
      measure()
      update()
    }
    const nodes: EventTarget[] = [window]
    if (root !== window) nodes.push(root)
    nodes.forEach((node) => node.addEventListener("scroll", update, { passive: true }))
    window.addEventListener("resize", onResize)
    return () => {
      nodes.forEach((node) => node.removeEventListener("scroll", update))
      window.removeEventListener("resize", onResize)
    }
  }, [section, progress, offset[0], offset[1], offset[2], offset[3]])

  return progress
}

function readScroll(root: HTMLElement | Window) {
  if (root instanceof HTMLElement) return { view: root.clientHeight, scrollTop: root.scrollTop, element: root }
  return { view: window.innerHeight, scrollTop: window.scrollY, element: null }
}

function nearestScroller(start: HTMLElement): HTMLElement | Window {
  let node = start.parentElement
  while (node) {
    const overflow = getComputedStyle(node).overflowY
    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight + 1) return node
    node = node.parentElement
  }
  return window
}

function scrollFor(targetEdge: Edge, containerEdge: Edge, top: number, height: number, view: number) {
  const targetPoint = targetEdge === "start" ? top : top + height
  const inset = containerEdge === "start" ? 0 : view
  return targetPoint - inset
}

function topWithin(el: HTMLElement, ancestor: HTMLElement) {
  let top = 0
  let node: HTMLElement | null = el
  while (node && node !== ancestor) {
    top += node.offsetTop
    node = node.offsetParent as HTMLElement | null
  }
  return top
}

function documentTop(el: HTMLElement) {
  let top = 0
  let node: HTMLElement | null = el
  while (node) {
    top += node.offsetTop
    node = node.offsetParent as HTMLElement | null
  }
  return top
}
