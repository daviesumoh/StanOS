"use client"

import { motion, type MotionValue } from "framer-motion"
import type { ReactNode } from "react"

export function Phone({ children, shadow }: { children: ReactNode; shadow?: MotionValue<string> | string }) {
  return (
    <motion.div className="relative h-[644px] w-[304px] shrink-0" style={{ boxShadow: shadow ?? REST_SHADOW, borderRadius: 52 }}>
      <div
        className="absolute inset-0 rounded-[52px]"
        style={{
          background: "linear-gradient(155deg, #fbfbfc 0%, #d7d7dc 20%, #9c9ca3 46%, #f0f0f3 68%, #b7b7be 100%)",
        }}
      />
      <span className="absolute -left-[2px] top-[112px] h-[22px] w-[3px] rounded-l-full bg-[#8a8a90]" />
      <span className="absolute -left-[2px] top-[148px] h-[42px] w-[3px] rounded-l-full bg-[#8a8a90]" />
      <span className="absolute -left-[2px] top-[198px] h-[42px] w-[3px] rounded-l-full bg-[#8a8a90]" />
      <span className="absolute -right-[2px] top-[168px] h-[64px] w-[3px] rounded-r-full bg-[#8a8a90]" />
      <div className="absolute inset-[5px] overflow-hidden rounded-[47px] bg-[#0c0c0e] p-[4px]">
        <div className="relative h-full w-full overflow-hidden rounded-[43px] bg-white">
          {children}
          <div className="absolute left-1/2 top-[9px] z-50 h-[21px] w-[78px] -translate-x-1/2 rounded-full bg-black" />
        </div>
      </div>
    </motion.div>
  )
}

export const REST_SHADOW =
  "0 22px 40px -16px rgba(27,23,48,0.28), 0 6px 14px -8px rgba(27,23,48,0.16)"
