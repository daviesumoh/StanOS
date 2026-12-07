type Tone = "onLight" | "onDark" | "onViolet"

const TONES: Record<Tone, { primary: string; onPrimary: string }> = {
  onLight: { primary: "#5b4bff", onPrimary: "#ffffff" },
  onDark: { primary: "#7a6bff", onPrimary: "#ffffff" },
  onViolet: { primary: "#ffffff", onPrimary: "#5b4bff" },
}

export function Mark({ size, tone = "onLight", className }: { size?: number; tone?: Tone; className?: string }) {
  const c = TONES[tone]
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden className={className}>
      <path
        d="M18 4H30A14 14 0 0 1 44 18V22A14 14 0 0 1 30 36H16L7.5 43V33A14 14 0 0 1 4 22V18A14 14 0 0 1 18 4Z"
        fill={c.primary}
      />
      <path
        d="M15.5 27V13.5L24 22.5L32.5 13.5V27"
        stroke={c.onPrimary}
        strokeWidth={3.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** The bubble and the Moot name at one optical size. The tail hangs below the word, so the bar lines up with the name. */
export function Lockup({ size, dark, className }: { size: number; dark?: boolean; className?: string }) {
  const text = dark ? "#ffffff" : "#1b1730"
  const fontSize = size * 0.6
  const bubbleTop = fontSize / 2 - size * (20 / 48)
  return (
    <span className={`inline-flex flex-nowrap items-center ${className ?? ""}`} style={{ gap: size * 0.26 }}>
      <span className="relative shrink-0" style={{ width: size, height: fontSize }}>
        <span className="absolute left-0" style={{ top: bubbleTop }}>
          <Mark size={size} tone={dark ? "onDark" : "onLight"} />
        </span>
      </span>
      <span className="whitespace-nowrap font-bold leading-none" style={{ fontSize, color: text, letterSpacing: "-0.045em" }}>
        Moot
      </span>
    </span>
  )
}
