"use client"

import Link from "next/link"
import { CircleAlert, CircleCheck } from "lucide-react"
import { useState } from "react"
import { READY_STATES, type ConnectAction, type ConnectRow } from "@/lib/account/connections"
import { ProviderIcon } from "@/components/ui/WorkspaceVisuals"

const GROUPS: { id: string; title: string; detail: string }[] = [
  { id: "Calendars", title: "Calendars and email", detail: "Who you actually email and meet: the strongest signal for warm intros. Add as many accounts as you use." },
  { id: "Messaging", title: "Messaging", detail: "Where Moot talks with you." },
  { id: "Network", title: "Your network", detail: "Sources Moot searches for introduction routes." },
  { id: "Store", title: "What you're building", detail: "Context Moot uses when asking on your behalf." },
]

const LABELS: Record<string, string> = { x: "X", instagram: "Instagram", linkedin: "LinkedIn", contacts: "Contacts", stan: "Stan store" }

export function ConnectView({ accounts, saved, error, xReady, welcome }: { accounts: ConnectRow[]; saved?: string; error?: string; xReady: boolean; welcome?: boolean }) {
  const ready = accounts.filter((account) => READY_STATES.includes(account.state)).length
  return <section className="settings-page">
    <div className="settings-body">
      <header>
        <h1>Connections</h1>
        <p>Bring your network together so Moot can find the people you can reach, wherever you already know them.</p>
        <p className="mt-3! text-[12px]! tnum">{ready} of {accounts.length} connected</p>
      </header>
      {welcome ? <p role="status" className="notice"><CircleCheck />You&apos;re in. Last step: upload your contacts so Moot knows who you know. Skip anything you don&apos;t use. <Link href="/inbox" className="underline">I&apos;m done</Link></p> : null}
      {saved ? <p role="status" className="notice"><CircleCheck />{saved}</p> : null}
      {error ? <p role="alert" className="notice" data-tone="bad"><CircleAlert />{error}</p> : null}
      {GROUPS.map((group) => {
        const rows = accounts.filter((account) => account.group === group.id)
        if (!rows.length) return null
        return <section key={group.id} className="settings-group" aria-labelledby={`group-${group.id}`}>
          <h2 id={`group-${group.id}`}>{group.title}</h2>
          <p>{group.detail}</p>
          <ul className="settings-list">
            {rows.map((account) => <ConnectionRow key={account.name} account={account} xReady={xReady} />)}
          </ul>
        </section>
      })}
    </div>
  </section>
}

function ConnectionRow({ account, xReady }: { account: ConnectRow; xReady: boolean }) {
  const ready = READY_STATES.includes(account.state)
  return <li className="settings-row">
    <ProviderIcon name={account.name} />
    <div className="min-w-0 flex-1">
      <p className="settings-row-name">
        {account.name}
        <span className="badge h-5! px-1.5! text-[11px]!" data-tone={ready ? "done" : "closed"}><span className="status-dot" />{account.state}</span>
      </p>
      <p className="settings-row-detail">{account.detail}</p>
    </div>
    <div className="settings-actions">
      {account.disconnect ? <DisconnectButton provider={account.disconnect} /> : null}
      <RowAction action={account.action} ready={ready} xReady={xReady} />
    </div>
  </li>
}

function DisconnectButton({ provider }: { provider: string }) {
  const name = LABELS[provider] ?? "this source"
  return <form action="/api/accounts/disconnect" method="post" onSubmit={(event) => {
    if (!window.confirm(`Disconnect ${name}? Moot will stop using what it added.`)) event.preventDefault()
  }}>
    <input type="hidden" name="provider" value={provider} />
    <button type="submit" className="btn btn-ghost btn-sm btn-disconnect">Disconnect</button>
  </form>
}

function RowAction({ action, ready, xReady }: { action: ConnectAction; ready: boolean; xReady: boolean }) {
  const tone = ready ? "btn-ghost" : "btn-secondary"
  if (action.kind === "thread" || action.kind === "link") return <Link href={action.href} className={`btn btn-sm ${tone}`}>{action.label}</Link>
  if (action.kind === "post") return <form action={action.action} method="post">
    {Object.entries(action.fields).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
    <button type="submit" className={`btn btn-sm ${tone}`} disabled={!xReady} title={xReady ? undefined : "Account connections are currently unavailable."}>{action.label}</button>
  </form>
  if (action.kind === "off") return <button type="button" className="btn btn-sm btn-ghost" disabled title="The hackathon's over, so this is turned off.">{action.label}</button>
  if (action.kind === "x") {
    return <form action="/api/accounts/x/connect" method="post">
      <button type="submit" className={`btn btn-sm ${tone}`} disabled={!xReady} title={xReady ? undefined : "X connection is currently unavailable."}>{action.label}</button>
    </form>
  }
  if (action.kind === "upload") {
    return <form action="/api/accounts" method="post" encType="multipart/form-data">
      <input type="hidden" name="provider" value="export" />
      <input type="hidden" name="source" value={action.source} />
      <label className={`btn btn-sm ${tone}`}>
        {action.label}
        <input type="file" name="file" required accept={action.accept} className="sr-only" onChange={(event) => { if (event.target.files?.[0]) event.target.form?.requestSubmit() }} />
      </label>
    </form>
  }
  return <StoreLink action={action} ready={ready} />
}

function StoreLink({ action, ready }: { action: Extract<ConnectAction, { kind: "store" }>; ready: boolean }) {
  const [open, setOpen] = useState(false)
  if (!open) return <button type="button" className={`btn btn-sm ${ready ? "btn-ghost" : "btn-secondary"}`} onClick={() => setOpen(true)}>{action.label}</button>
  return <form action="/api/accounts" method="post" className="settings-inline">
    <input type="hidden" name="provider" value="stan" />
    <input name="external_id" defaultValue={action.value} required placeholder="stan.store/yourname" autoComplete="url" inputMode="url" autoCapitalize="none" spellCheck={false} autoFocus className="settings-inline-input" />
    <button type="submit" className="btn btn-sm btn-primary">Save</button>
  </form>
}
