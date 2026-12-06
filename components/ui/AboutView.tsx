"use client"

import { CircleAlert, CircleCheck } from "lucide-react"
import { useState } from "react"
import { ABOUT_MAX, SHARE_LEVELS, type ShareLevel } from "@/lib/account/share-levels"

const LEVELS = [1, 2, 3] as const

/** What StanOS tells people about you, and how much it shares (lib/account/about-me.ts). */
export function AboutView({ about: savedAbout, hint = "", level: savedLevel, name }: { about: string; hint?: string; level: ShareLevel; name: string }) {
  const [about, setAbout] = useState(savedAbout)
  const [level, setLevel] = useState<ShareLevel>(savedLevel)
  const [saved, setSaved] = useState({ about: savedAbout, level: savedLevel })
  const [status, setStatus] = useState<{ tone: "ok" | "bad"; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const dirty = about.trim() !== saved.about || level !== saved.level

  async function save() {
    setBusy(true)
    setStatus(null)
    try {
      const response = await fetch("/api/account/about", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...(about.trim() !== saved.about ? { about: about.trim() } : {}), level }) })
      const body = (await response.json().catch(() => ({}))) as { error?: string; about?: string; level?: ShareLevel }
      if (!response.ok) throw new Error(body.error ?? "That didn't save. Try again.")
      const next = { about: body.about ?? "", level: body.level ?? level }
      setAbout(next.about)
      setLevel(next.level)
      setSaved(next)
      setStatus({ tone: "ok", text: "Saved. StanOS will use this in your next intros." })
    } catch (error) {
      setStatus({ tone: "bad", text: error instanceof Error ? error.message : "That didn't save. Try again." })
    } finally {
      setBusy(false)
    }
  }

  const first = name.trim().split(/\s+/)[0] || "You"
  const line = about.trim().split(/(?<=[.!?])\s/)[0]?.replace(/[.!]+$/, "").slice(0, 60)
  const preview = `Hi Maya, Rohan wants to introduce you to ${first}${level >= 2 && line ? ` (${line})` : ""} about a collab.${level === 3 ? ` ${first} and Rohan have met.` : ""} Want me to put you in a group chat? YES or NO.`

  return <section className="settings-page">
    <div className="settings-body">
      <header>
        <h1>About you</h1>
        <p>What StanOS tells people when it introduces you, and how much it shares. You can also text &ldquo;about me&rdquo;, &ldquo;share less&rdquo; or &ldquo;share more&rdquo;.</p>
      </header>
      {status ? <p role={status.tone === "ok" ? "status" : "alert"} className="notice" data-tone={status.tone === "bad" ? "bad" : undefined}>{status.tone === "ok" ? <CircleCheck /> : <CircleAlert />}{status.text}</p> : null}

      <section className="settings-group" aria-labelledby="about-me">
        <h2 id="about-me">About me</h2>
        <p>One or two lines on what you do. The first sentence goes in asks; leave it empty to say nothing.</p>
        <div className="settings-list">
          <div className="settings-row flex-col items-stretch!">
            <textarea
              aria-labelledby="about-me"
              value={about}
              maxLength={ABOUT_MAX}
              rows={3}
              placeholder={hint || "I make cooking videos in Toronto and I'm looking for brand partners."}
              onChange={(event) => setAbout(event.target.value)}
              className="w-full resize-none rounded-lg bg-white px-3 py-2 text-[14px] leading-normal text-ink outline-none shadow-[0_0_0_1px_var(--color-line-strong)] focus-visible:shadow-[0_0_0_1px_var(--color-brand),0_0_0_4px_rgb(91_75_255/0.14)]"
            />
            <p className="settings-row-detail text-right tnum">{about.length}/{ABOUT_MAX}</p>
          </div>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="sharing">
        <h2 id="sharing">Sharing</h2>
        <p>What the people you&apos;re introduced to hear about you. Your number is only shared once both people say yes.</p>
        <ul className="settings-list" role="radiogroup" aria-labelledby="sharing">
          {LEVELS.map((value) => <li key={value} className="settings-row">
            <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
              <input type="radio" name="share-level" value={value} checked={level === value} onChange={() => setLevel(value)} className="mt-1 accent-[var(--color-brand)]" />
              <span className="min-w-0 flex-1">
                <span className="settings-row-name">{SHARE_LEVELS[value].label}{value === 2 ? <span className="badge h-5! px-1.5! text-[11px]!" data-tone="closed">Default</span> : null}</span>
                <span className="settings-row-detail block">{SHARE_LEVELS[value].detail}</span>
              </span>
            </label>
          </li>)}
        </ul>
      </section>

      <section className="settings-group" aria-labelledby="preview">
        <h2 id="preview">Preview</h2>
        <p>An ask StanOS might send for you.</p>
        <div className="settings-list"><p className="settings-row text-[13px] leading-relaxed text-ink">{preview}</p></div>
      </section>

      <div className="mt-6 flex justify-end">
        <button type="button" className="btn btn-primary" disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  </section>
}
