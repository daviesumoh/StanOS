import Link from "next/link"
import { ChevronRight, CircleCheck } from "lucide-react"
import { READY_STATES, type ConnectRow } from "@/lib/account/connections"
import { ProviderIcon } from "@/components/ui/WorkspaceVisuals"

const GROUPS: { id: string; title: string; detail: string }[] = [
  { id: "Calendars", title: "Calendars and email", detail: "Who you actually email and meet: the strongest signal for warm intros. Add as many accounts as you use." },
  { id: "Messaging", title: "Messaging", detail: "Where StanOS talks with you." },
  { id: "Network", title: "Your network", detail: "Sources StanOS searches for introduction routes." },
  { id: "Store", title: "What you're building", detail: "Context StanOS uses when asking on your behalf." },
]

const READY = READY_STATES

export function ConnectView({ accounts, saved, error, welcome }: { accounts: ConnectRow[]; saved?: string; error?: string; welcome?: boolean }) {
  const ready = accounts.filter((account) => READY.includes(account.state)).length
  return <section className="settings-page">
    <div className="settings-body">
      <header>
        <h1>Connections</h1>
        <p>Bring your network together so StanOS can find the people you can reach, wherever you already know them.</p>
        <p className="mt-3! text-[12px]! tnum">{ready} of {accounts.length} connected</p>
      </header>
      {welcome ? <p role="status" className="notice"><CircleCheck />You&apos;re in. Last step: connect your calendars and email so StanOS knows who you actually talk to. Skip anything you don&apos;t use. <Link href="/inbox" className="underline">I&apos;m done</Link></p> : null}
      {saved ? <p role="status" className="notice"><CircleCheck />{saved}</p> : null}
      {error ? <p role="alert" className="notice" data-tone="error">{error}</p> : null}
      {GROUPS.map((group) => {
        const rows = accounts.filter((account) => account.group === group.id)
        if (!rows.length) return null
        return <section key={group.id} className="settings-group" aria-labelledby={`group-${group.id}`}>
          <h2 id={`group-${group.id}`}>{group.title}</h2>
          <p>{group.detail}</p>
          <ul className="settings-list">
            {rows.map((account) => <ConnectionRow key={account.name} account={account} />)}
          </ul>
        </section>
      })}
    </div>
  </section>
}

function ConnectionRow({ account }: { account: ConnectRow }) {
  const ready = READY.includes(account.state)
  return <li className="settings-row">
    <ProviderIcon name={account.name} />
    <div className="min-w-0 flex-1">
      <p className="settings-row-name">
        {account.name}
        <span className="badge h-5! px-1.5! text-[11px]!" data-tone={ready ? "done" : "closed"}><span className="status-dot" />{account.state}</span>
      </p>
      <p className="settings-row-detail">{account.detail}</p>
    </div>
    {account.post
      ? <form action={account.post.action} method="post">
          {Object.entries(account.post.fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <button type="submit" className={`btn btn-sm ${ready ? "btn-ghost" : "btn-secondary"}`}>{account.action}{ready ? null : <ChevronRight />}</button>
        </form>
      : <Link href={account.href} className={`btn btn-sm ${ready ? "btn-ghost" : "btn-secondary"}`}>{account.action}{ready ? null : <ChevronRight />}</Link>}
  </li>
}
