// The sharing levels and limits, with no server imports: the /you page uses them in the browser.

export const ABOUT_MAX = 280
export type ShareLevel = 1 | 2 | 3
export const DEFAULT_SHARE: ShareLevel = 2

export const SHARE_LEVELS: Record<ShareLevel, { label: string; detail: string }> = {
  1: { label: "Just my name", detail: "People you're introduced to see your first name, who's introducing you, and what it's about. Nothing you wrote, and no connection details." },
  2: { label: "Name + about me", detail: "Plus your about me, in the ask and in the heads-up before you meet." },
  3: { label: "Name, about me + how we're connected", detail: "Plus how you know the friend introducing you, like that you've met or follow each other. Never how often or what you wrote." },
}

export function isShareLevel(v: unknown): v is ShareLevel {
  return v === 1 || v === 2 || v === 3
}
