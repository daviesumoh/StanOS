"use client"

import { motion, useReducedMotion, useSpring, useTransform } from "framer-motion"
import { useRef } from "react"
import { Phone } from "@/components/landing/Phone"
import { StaticThread, TONES } from "@/components/landing/Messages"
import { useScrub } from "@/components/landing/useScrub"

export function SceneStage() {
  const section = useRef<HTMLElement>(null)
  const reduce = useReducedMotion()
  const scrollYProgress = useScrub(section, ["start", "end", "end", "start"])
  const smooth = useSpring(scrollYProgress, { stiffness: 140, damping: 30, mass: 0.45 })
  const p = reduce ? scrollYProgress : smooth
  const phoneY = useTransform(p, [0, 0.55, 1], reduce ? [0, 0, 0] : [240, 0, -90])
  const phoneRotate = useTransform(p, [0, 0.55], reduce ? [0, 0] : [4, 0])

  return (
    <section ref={section} id="after" className="px-2.5 md:px-4">
      <div className="relative flex h-[calc(100svh-20px)] min-h-[520px] items-center justify-center overflow-hidden rounded-[30px] bg-stage sm:min-h-[640px] md:h-[calc(100svh-32px)] md:rounded-[44px]">
        <div className="origin-center max-sm:scale-[0.72] sm:max-md:scale-[0.86]">
        <motion.div style={{ y: phoneY, rotate: phoneRotate }}>
          <Phone>
            <StaticThread
              title="You, Luke, Davies"
              people={[
                { letter: "R", tone: TONES.you },
                { letter: "L", tone: TONES.luke },
                { letter: "D", tone: TONES.davies },
              ]}
              messages={GROUP}
            />
          </Phone>
        </motion.div>
        </div>
      </div>
      <div className="mx-auto grid max-w-[1180px] gap-6 px-4 pt-14 md:grid-cols-[1.5fr_1fr] md:px-6">
        <h2 className="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] md:text-[34px]">After the yes, StanOS steps back.</h2>
        <p className="max-w-[40ch] text-[15px] leading-6 text-mute">Three people, one thread. A no, or three quiet days, and StanOS tries the next person.</p>
      </div>
    </section>
  )
}

const GROUP = [
  { from: "them" as const, label: "StanOS", text: "Davies, meet Rohan. He wants a Toronto creator to co-host a workshop around his content planner." },
  { from: "them" as const, label: "Davies", text: "Saturday, 2 PM at my studio on Ossington?" },
  { from: "you" as const, text: "Done. I will bring planners for everyone." },
  { from: "them" as const, label: "Luke", text: "Send me photos after." },
]
