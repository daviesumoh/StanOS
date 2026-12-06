"use client"

import { motion, useReducedMotion, useSpring, useTransform } from "framer-motion"
import { useRef } from "react"
import { Phone } from "@/components/landing/Phone"
import { StaticThread, TONES } from "@/components/landing/Messages"
import { useScrub } from "@/components/landing/useScrub"

export function PairStage() {
  const section = useRef<HTMLElement>(null)
  const reduce = useReducedMotion()
  const scrollYProgress = useScrub(section, ["start", "end", "end", "start"])
  const smooth = useSpring(scrollYProgress, { stiffness: 140, damping: 30, mass: 0.45 })
  const p = reduce ? scrollYProgress : smooth
  const leftY = useTransform(p, [0, 0.5, 1], reduce ? [0, 0, 0] : [150, 0, -70])
  const rightY = useTransform(p, [0, 0.5, 1], reduce ? [0, 0, 0] : [280, 30, -140])
  const leftRotate = useTransform(p, [0, 0.5], reduce ? [0, 0] : [-7, -2])
  const rightRotate = useTransform(p, [0, 0.5], reduce ? [0, 0] : [7, 2])

  return (
    <section ref={section} id="private" className="px-2.5 md:px-4">
      <div className="relative flex h-[calc(100svh-20px)] min-h-[520px] items-center justify-center overflow-hidden rounded-[30px] bg-stage sm:min-h-[640px] md:h-[calc(100svh-32px)] md:rounded-[44px]">
        <div className="absolute inset-0 flex items-center justify-center">
        <div className="origin-center scale-[0.42] sm:scale-[0.72] lg:scale-[0.92]">
        <div className="flex items-start gap-6 sm:gap-16">
          <motion.div className="flex flex-col items-center" style={{ y: leftY, rotate: leftRotate }}>
            <Phone>
              <StaticThread title="StanOS" people={[{ letter: "S", tone: TONES.stan }]} messages={YOURS} />
            </Phone>
            <p className="mt-9 text-[17px] font-medium text-ink-soft">Your thread</p>
          </motion.div>
          <motion.div className="flex flex-col items-center" style={{ y: rightY, rotate: rightRotate }}>
            <Phone>
              <StaticThread title="StanOS" people={[{ letter: "S", tone: TONES.stan }]} messages={LUKES} />
            </Phone>
            <p className="mt-9 text-[17px] font-medium text-ink-soft">Luke’s thread</p>
          </motion.div>
        </div>
        </div>
        </div>
      </div>
      <div className="mx-auto grid max-w-[1180px] gap-6 px-4 pb-28 pt-14 md:grid-cols-[1.5fr_1fr] md:px-6">
        <h2 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] md:text-[34px]">Each person is asked in private.</h2>
        <p className="max-w-[40ch] text-[15px] leading-6 text-mute">Luke gets the ask in his own thread. Davies hears nothing until Luke says yes.</p>
      </div>
    </section>
  )
}

const YOURS = [
  { from: "them" as const, text: "Luke knows Davies, and Davies follows him back. Ask Luke?" },
  { from: "you" as const, text: "YES" },
  { from: "them" as const, text: "Asking Luke in his own thread. Davies hears nothing until he says yes." },
  { from: "them" as const, text: "Luke said yes. Asking Davies now." },
]

const LUKES = [
  { from: "them" as const, text: "Rohan wants to meet Davies to co-host a workshop around his content planner. You know them both. Introduce them?" },
  { from: "you" as const, text: "Yes, they would get along." },
  { from: "them" as const, text: "Thanks. I will ask Davies, and only open a group if he says yes too." },
]
