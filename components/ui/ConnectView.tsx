import Link from "next/link"

const GROUPS = ["Messaging", "Network", "Store"]

export type ConnectRow = {
  group: string
  name: string
  detail: string
  state: string
  action: string
  href: string
}

export function ConnectView({ accounts, saved }: { accounts: ConnectRow[]; saved?: string }) {
  return (
    <section className="min-w-0 flex-1 overflow-auto">
      <header className="border-b border-line px-8 py-6">
        <h1 className="text-[22px] font-semibold tracking-[-0.03em]">Connect</h1>
        <p className="mt-2 max-w-[46ch] text-[14px] leading-6 text-mute">
          Your number is on the account. Texts with StanOS show up in the inbox. Connect a network when you want intros from it.
        </p>
        {saved ? <p className="mt-3 text-[13px] font-medium text-ink">Saved {saved}.</p> : null}
      </header>
      <div className="mx-auto max-w-2xl px-8 py-6">
        {GROUPS.map((group) => (
          <div key={group} className="mb-7">
            <h2 className="mb-2 text-[11px] font-medium text-faint">{group}</h2>
            <ul className="overflow-hidden rounded-2xl border border-line">
              {accounts
                .filter((account) => account.group === group)
                .map((account) => (
                  <li key={account.name} className="flex items-center gap-4 border-b border-line px-4 py-3.5 last:border-b-0">
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium">{account.name}</p>
                      <p className="truncate text-[12px] text-mute">{account.detail}</p>
                    </div>
                    <span className="hidden text-[12px] text-mute sm:inline">{account.state}</span>
                    <Link
                      href={account.href}
                      className={`pressable shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-semibold ${
                        account.state === "Connected" ? "bg-stage text-ink-soft" : "bg-imessage text-white"
                      }`}
                    >
                      {account.action}
                    </Link>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
