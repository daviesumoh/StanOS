"use client"

import { motion, useReducedMotion, useSpring, useTransform, type MotionValue } from "framer-motion"
import { useRef, type ReactNode } from "react"
import { Phone } from "@/components/landing/Phone"
import { Avatar, Bubble, ComposeBar, Keyboard, StatusBar, ThreadHeader, TONES, TypingBubble } from "@/components/landing/Messages"
import { useScrub } from "@/components/landing/useScrub"

const EASE = [0.23, 1, 0.32, 1] as const

export function IntroStage() {
  const section = useRef<HTMLElement>(null)
  const reduce = useReducedMotion()
  const scrollYProgress = useScrub(section, ["start", "start", "end", "end"])
  const smooth = useSpring(scrollYProgress, { stiffness: 420, damping: 46, mass: 0.22, restDelta: 0.0002 })
  const body = reduce ? scrollYProgress : smooth

  const tiltX = useTransform(body, [0, 0.1, 0.2, 0.38, 0.5, 0.64, 0.82, 1], reduce ? [0, 0, 0, 0, 0, 0, 0, 0] : [14, 6, 2, 9, 3, 7, 4, -18])
  const tiltY = useTransform(body, [0, 0.1, 0.22, 0.36, 0.5, 0.66, 0.82, 1], reduce ? [0, 0, 0, 0, 0, 0, 0, 0] : [-18, -8, -2, 14, 2, -12, -4, -8])
  const phoneY = useTransform(body, [0, 0.1, 0.22, 0.36, 0.5, 0.66, 0.82, 1], reduce ? [-36, -36, -36, -36, -36, -36, -36, -36] : [0, -36, -36, -36, -36, -36, -36, -960])
  const phoneScale = useTransform(body, [0, 0.08, 0.2, 0.34, 0.46, 0.56, 0.68, 0.82, 1], reduce ? [1, 1, 1, 1, 1, 1, 1, 1, 1] : [0.96, 1, 1.06, 1.06, 1, 1.04, 1, 1, 1])
  const floorOpacity = useTransform(body, [0.16, 0.24, 0.34, 0.44, 0.84, 0.94], [1, 0.15, 0.15, 1, 1, 0])
  const floorScale = useTransform(phoneScale, (scale) => 0.85 + scale * 0.2)
  const wordY = useTransform(body, [0, 1], [0, -8])
  const chrome = useTransform(body, [0, 0.12, 0.18, 0.36, 0.44, 0.52, 0.6, 0.7, 0.82, 0.9], [1, 1, 0, 0, 1, 0, 0, 1, 1, 0])
  const hint = useTransform(body, [0, 0.04], [1, 0])

  return (
    <section ref={section} id="intro" className="relative h-[640vh]">
      <h1 className="sr-only">StanOS: text who you want to meet</h1>
      <div className="sticky top-[calc(4rem+env(safe-area-inset-top,0px))] h-[calc(100svh-4rem-env(safe-area-inset-top,0px))] overflow-x-clip p-2.5 md:p-4">
        <div className="relative flex h-full flex-col overflow-hidden rounded-[30px] bg-stage md:block md:rounded-[44px]">
          <div className="relative min-h-0 flex-1 overflow-hidden md:absolute md:inset-0">
          <motion.div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 hidden items-end justify-center md:flex md:pb-[20%]" style={{ y: wordY }}>
            <p className="select-none whitespace-nowrap text-[16vw] font-semibold leading-[0.8] tracking-[-0.045em] text-ink">
              <motion.span className="inline-block" initial={reduce ? { opacity: 0 } : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE }}>
                Stan
              </motion.span>
              <motion.span className="inline-block text-teal" initial={reduce ? { opacity: 0 } : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: EASE, delay: reduce ? 0 : 0.07 }}>
                OS
              </motion.span>
            </p>
          </motion.div>
          <div className="absolute inset-0 flex items-end justify-center pb-3 md:items-center md:pb-0">
            <div className="origin-bottom scale-[0.58] min-[420px]:scale-[0.66] sm:origin-center sm:scale-[0.82] [@media(min-width:640px)_and_(min-height:820px)]:scale-100">
              <motion.div
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 42, rotateX: 14 }}
                animate={{ opacity: 1, y: 0, rotateX: 0 }}
                transition={{ duration: reduce ? 0.3 : 0.85, ease: EASE, delay: reduce ? 0 : 0.16 }}
                style={{ transformPerspective: 1100, transformOrigin: "50% 88%" }}
              >
                <motion.div className="relative" style={{ y: phoneY, scale: phoneScale, willChange: "transform" }}>
                  <p aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 w-[440px] -translate-x-1/2 -translate-y-1/2 select-none whitespace-nowrap text-center text-[132px] font-semibold leading-[0.8] tracking-[-0.045em] text-ink md:hidden">
                    Stan<span className="text-teal">OS</span>
                  </p>
                  <motion.div aria-hidden className="absolute -bottom-5 left-[18px] h-8 w-[268px] rounded-[50%] bg-ink/20 blur-[12px]" style={{ opacity: floorOpacity, scaleX: floorScale }} />
                  <motion.div style={{ rotateX: tiltX, rotateY: tiltY, transformPerspective: 1100 }}>
                    <Phone>
                      <IntroScreens p={body} />
                    </Phone>
                  </motion.div>
                </motion.div>
              </motion.div>
            </div>
          </div>
          </div>
          <motion.div className="pointer-events-none relative z-10 shrink-0 px-5 pb-5 pt-1 md:absolute md:inset-0 md:p-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4, ease: EASE, delay: reduce ? 0 : 0.48 }}>
            <motion.div className="md:absolute md:inset-x-auto md:bottom-20 md:left-10 md:w-[300px]" style={{ opacity: chrome }}>
              <div className="flex justify-center gap-1.5 md:justify-start">
                {CAPTIONS.map((caption) => (
                  <Tick key={caption.text} p={body} from={caption.from} to={caption.to} />
                ))}
              </div>
              <div className="relative mt-3 h-[44px]">
                {CAPTIONS.map((caption, index) => (
                  <Caption key={caption.text} p={body} from={caption.from} to={caption.to} first={index === 0}>
                    {caption.text}
                  </Caption>
                ))}
              </div>
            </motion.div>
            <motion.p className="absolute bottom-9 right-10 hidden items-center gap-2 text-[13px] text-mute md:flex" style={{ opacity: hint }}>
              Scroll to send the text
              <svg width="10" height="12" viewBox="0 0 10 12" fill="none" aria-hidden>
                <path d="M5 1v10M1 7l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </motion.p>
          </motion.div>
        </div>
      </div>
    </section>
  )
}

function IntroScreens({ p }: { p: MotionValue<number> }) {
  const kb = useTransform(p, [0.02, 0.06, 0.16, 0.2, 0.4, 0.44, 0.5, 0.54], [0, 1, 1, 0, 0, 1, 1, 0])
  const kbY = useTransform(kb, (v) => (1 - v) * KB)
  const liftY = useTransform(kb, (v) => -v * (KB - HOME))
  const typed = useTransform(p, typedAt)
  const threadX = useTransform(p, [0.58, 0.66], ["0%", "-28%"])
  const dim = useTransform(p, [0.58, 0.66], [0, 0.16])
  const groupX = useTransform(p, [0.58, 0.66], ["102%", "0%"])

  return (
    <div className="absolute inset-0 overflow-hidden bg-white">
      <motion.div className="absolute inset-0 flex flex-col" style={{ x: threadX }}>
        <div className="bg-[#F7F7F8]">
          <StatusBar />
          <ThreadHeader title="StanOS" people={[{ letter: "S", tone: TONES.stan }]} />
        </div>
        <div className="relative flex-1 overflow-hidden">
          <motion.div className="absolute inset-x-0 top-0 flex flex-col justify-end px-3 pb-2" style={{ y: liftY, bottom: 48 + HOME }}>
            <p className="text-center text-[10.5px] font-medium text-faint">Today 4:02 PM</p>
            <Reveal p={p} at={[0.155, 0.19]} h={108} side="you">
              <Bubble from="you">{ASK}</Bubble>
            </Reveal>
            <Window p={p} at={[0.19, 0.22, 0.26, 0.28]} h={48}>
              <TypingBubble />
            </Window>
            <Reveal p={p} at={[0.27, 0.32]} h={200} side="them">
              <IntroCard p={p} />
            </Reveal>
            <Reveal p={p} at={[0.48, 0.52]} h={44} side="you">
              <Bubble from="you">YES</Bubble>
            </Reveal>
            <Reveal p={p} at={[0.52, 0.56]} h={88} side="them">
              <Bubble from="them">Asking Luke in his own thread. Davies hears nothing until he says yes.</Bubble>
            </Reveal>
          </motion.div>
          <motion.div className="absolute inset-x-0 bottom-0" style={{ y: liftY }}>
            <ComposeBar typed={typed} />
            <HomeBar />
          </motion.div>
        </div>
        <motion.div className="absolute inset-x-0 bottom-0 z-20" style={{ y: kbY }}>
          <Keyboard typed={typed} />
        </motion.div>
        <motion.div className="pointer-events-none absolute inset-0 z-30 bg-black" style={{ opacity: dim }} />
      </motion.div>
      <motion.div className="absolute inset-0 z-40 shadow-[-14px_0_30px_rgba(0,0,0,0.14)]" style={{ x: groupX }}>
        <GroupScreen p={p} />
      </motion.div>
    </div>
  )
}

function IntroCard({ p }: { p: MotionValue<number> }) {
  const first = useTransform(p, [0.31, 0.35], [0, 1])
  const second = useTransform(p, [0.34, 0.38], [0, 1])
  return (
    <div className="w-[228px] rounded-[18px] rounded-bl-[6px] bg-bubble p-3 text-[14px] leading-[19px] text-ink">
      <p>
        <span className="font-semibold">Luke</span> knows Davies.
      </p>
      <div className="mt-2.5 flex items-start rounded-[12px] bg-white px-2.5 pb-2 pt-2.5">
        <PathNode letter="R" tone={TONES.you} name="You" />
        <motion.span className="mt-[15px] h-[1.5px] flex-1 origin-left bg-teal" style={{ scaleX: first }} />
        <PathNode letter="L" tone={TONES.luke} name="Luke" />
        <motion.span className="mt-[15px] h-[1.5px] flex-1 origin-left bg-teal" style={{ scaleX: second }} />
        <PathNode letter="D" tone={TONES.davies} name="Davies" />
      </div>
      <p className="mt-2.5">Davies follows him back. Ask Luke to introduce you?</p>
    </div>
  )
}

function PathNode({ letter, tone, name }: { letter: string; tone: string; name: string }) {
  return (
    <span className="flex w-[40px] flex-col items-center gap-1">
      <Avatar letter={letter} tone={tone} size={30} />
      <span className="text-[10px] font-medium text-mute">{name}</span>
    </span>
  )
}

function GroupScreen({ p }: { p: MotionValue<number> }) {
  return (
    <div className="flex h-full flex-col bg-white">
      <div className="bg-[#F7F7F8]">
        <StatusBar />
        <ThreadHeader
          title="You, Luke, Davies"
          people={[
            { letter: "R", tone: TONES.you },
            { letter: "L", tone: TONES.luke },
            { letter: "D", tone: TONES.davies },
          ]}
        />
      </div>
      <div className="flex flex-1 flex-col px-3 pt-3">
        <p className="text-center text-[10.5px] font-medium text-faint">StanOS added Luke and Davies</p>
        <Rise p={p} at={[0.66, 0.7]}>
          <Bubble from="them" label="StanOS">
            Davies, meet Rohan. He wants a Toronto creator to co-host a workshop around his content planner. Luke vouched for you both.
          </Bubble>
        </Rise>
        <Rise p={p} at={[0.7, 0.74]}>
          <Bubble from="them" label="Luke">
            You two will get along. Go make something.
          </Bubble>
        </Rise>
        <Rise p={p} at={[0.74, 0.78]}>
          <Bubble from="them" label="Davies">
            Hi Rohan! Free Saturday to talk it through?
          </Bubble>
        </Rise>
      </div>
      <ComposeBar />
      <HomeBar />
    </div>
  )
}

function Reveal({ p, at, h, side, children }: { p: MotionValue<number>; at: [number, number]; h: number; side: "you" | "them"; children: ReactNode }) {
  const maxHeight = useTransform(p, at, [0, h])
  const opacity = useTransform(p, [at[0] + (at[1] - at[0]) * 0.25, at[1]], [0, 1])
  const y = useTransform(p, at, [12, 0])
  const scale = useTransform(p, at, [0.96, 1])
  return (
    <motion.div className="shrink-0 overflow-hidden" style={{ maxHeight }}>
      <motion.div className="pt-2" style={{ opacity, y, scale, transformOrigin: side === "you" ? "100% 100%" : "0% 100%" }}>
        {children}
      </motion.div>
    </motion.div>
  )
}

function Window({ p, at, h, children }: { p: MotionValue<number>; at: [number, number, number, number]; h: number; children: ReactNode }) {
  const maxHeight = useTransform(p, at, [0, h, h, 0])
  const opacity = useTransform(p, at, [0, 1, 1, 0])
  const scale = useTransform(p, at, [0.96, 1, 1, 0.96])
  return (
    <motion.div className="shrink-0 overflow-hidden" style={{ maxHeight }}>
      <motion.div className="pt-2" style={{ opacity, scale, transformOrigin: "0% 100%" }}>
        {children}
      </motion.div>
    </motion.div>
  )
}

function Rise({ p, at, children }: { p: MotionValue<number>; at: [number, number]; children: ReactNode }) {
  const opacity = useTransform(p, at, [0, 1])
  const y = useTransform(p, at, [14, 0])
  const scale = useTransform(p, at, [0.97, 1])
  return (
    <motion.div className="pt-2.5" style={{ opacity, y, scale, transformOrigin: "0% 100%" }}>
      {children}
    </motion.div>
  )
}

function Tick({ p, from, to }: { p: MotionValue<number>; from: number; to: number }) {
  const fill = useTransform(p, [from, Math.min(to, 1)], [0, 1])
  return (
    <span className="h-[3px] w-9 overflow-hidden rounded-full bg-ink/10">
      <motion.span className="block h-full origin-left rounded-full bg-ink" style={{ scaleX: fill }} />
    </span>
  )
}

function Caption({ p, from, to, first, children }: { p: MotionValue<number>; from: number; to: number; first: boolean; children: ReactNode }) {
  const opacity = useTransform(p, first ? [0, to - 0.015, to + 0.005] : [from - 0.005, from + 0.015, to - 0.015, to + 0.005], first ? [1, 1, 0] : [0, 1, 1, 0])
  const y = useTransform(p, first ? [0, to + 0.005] : [from - 0.005, from + 0.015], first ? [0, 0] : [8, 0])
  return (
    <motion.p className="absolute inset-x-0 top-0 text-center text-[15px] leading-[22px] text-ink-soft md:text-left" style={{ opacity, y }}>
      {children}
    </motion.p>
  )
}

function HomeBar() {
  return (
    <div className="flex h-[22px] items-start justify-center bg-white pt-[6px]">
      <span className="h-[5px] w-[120px] rounded-full bg-ink" />
    </div>
  )
}

function typedAt(v: number) {
  if (v >= 0.06 && v < 0.16) {
    const t = Math.min(1, (v - 0.06) / 0.1)
    return ASK.slice(0, Math.round(ASK.length * t))
  }
  if (v >= 0.44 && v < 0.48) {
    const t = Math.min(1, (v - 0.44) / 0.04)
    return "YES".slice(0, Math.ceil(3 * t))
  }
  return ""
}

const ASK = "Collab with a Toronto makeup creator, 20k to 100k. Someone I know should intro me."
const KB = 216
const HOME = 22

const CAPTIONS = [
  { from: 0, to: 0.22, text: "Name who you want to meet." },
  { from: 0.22, to: 0.48, text: "StanOS finds a friend who can introduce you." },
  { from: 0.48, to: 0.66, text: "Luke is asked in his own thread." },
  { from: 0.66, to: 0.86, text: "Everyone’s in. The group opens." },
]
