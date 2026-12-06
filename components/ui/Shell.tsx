"use client"

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { BellDot, ChevronsUpDown, Inbox, Link2, LogOut, Sparkles, UserRound, Users, Waypoints, type LucideIcon } from "lucide-react"
import { Suspense, type CSSProperties, type ReactNode } from "react"
import { go } from "@/components/auth/api"
import { useSession } from "@/components/auth/use-session"
import { Lockup } from "@/components/brand/Mark"
import { formatPhone } from "@/lib/auth/validate"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { Avatar } from "@/components/ui/workspace"

type InboxViewId = "intros" | "asks" | "stan"

export function Shell({
  children,
  counts,
  defaultOpen = true,
}: {
  children: ReactNode
  counts: { all: number; needsYou: number }
  defaultOpen?: boolean
}) {
  const path = usePathname()
  const session = useSession()
  const name = session?.profile.name ?? ""
  const detail = session ? formatPhone(session.profile.phone) || session.email : ""

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" })
    go("/login")
  }

  return (
    <SidebarProvider defaultOpen={defaultOpen} className="workspace workspace-app h-dvh overflow-hidden bg-page text-ink" style={{ "--sidebar-width": "14.5rem" } as CSSProperties}>
      <Sidebar collapsible="icon" className="workspace-sidebar border-0">
        <SidebarHeader>
          <div className="sidebar-brand flex h-9 items-center gap-1 group-data-[collapsible=icon]:h-auto group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-2">
            <Link href="/" aria-label="StanOS" className="flex min-w-0 flex-1 items-center overflow-hidden rounded-md py-1 group-data-[collapsible=icon]:w-8 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:overflow-visible group-data-[collapsible=icon]:py-0">
              <Lockup size={30} className="group-data-[collapsible=icon]:[&>span:last-child]:hidden" />
            </Link>
            <SidebarTrigger className="size-7 shrink-0 rounded-md text-faint hover:bg-[var(--hover)] hover:text-ink group-data-[collapsible=icon]:size-8" />
          </div>
        </SidebarHeader>
        <SidebarContent className="pt-4">
          <Suspense fallback={<NavLinks path={path} view="intros" counts={counts} />}>
            <NavLinksLive path={path} counts={counts} />
          </Suspense>
        </SidebarContent>
        <SidebarFooter>
          <AccountMenu name={name} detail={detail} email={session?.email ?? ""} path={path} onSignOut={() => void signOut()} />
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>
      <SidebarInset className="min-h-0 bg-page">
        <div className="flex h-full min-h-0 flex-col">
          <div className="workspace-mobile-header flex shrink-0 items-center justify-between border-b border-line bg-page px-3 md:hidden">
            <Link href="/" aria-label="StanOS" className="pl-1">
              <Lockup size={30} />
            </Link>
            <SidebarTrigger className="size-11 rounded-lg text-mute" />
          </div>
          <div className="min-h-0 flex-1 md:py-2 md:pr-2">
            <div className="workspace-frame flex h-full min-w-0 overflow-hidden bg-white md:rounded-xl">
              <div key={path} className="pane-in flex h-full min-w-0 flex-1">
                {children}
              </div>
            </div>
          </div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}

function AccountMenu({
  name,
  detail,
  email,
  path,
  onSignOut,
}: {
  name: string
  detail: string
  email: string
  path: string
  onSignOut: () => void
}) {
  const { isMobile } = useSidebar()
  const label = name || "Your account"
  const subtitle = email || detail

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                tooltip={label}
                className="sidebar-account rounded-lg data-open:bg-sidebar-accent data-popup-open:bg-sidebar-accent"
              />
            }
          >
            <Avatar name={name || "You"} size={28} />
            <span className="grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
              <span className="truncate text-[13px] font-medium text-ink">{label}</span>
              <span className="truncate text-[11px] text-faint">{subtitle}</span>
            </span>
            <ChevronsUpDown className="ml-auto size-3.5! text-faint group-data-[collapsible=icon]:hidden" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="workspace w-60 min-w-60 rounded-xl p-1 shadow-[var(--shadow-float)] ring-0" side={isMobile ? "top" : "right"} align="end" sideOffset={8}>
            <DropdownMenuGroup>
              <DropdownMenuLabel className="p-0 font-normal">
                <div className="flex items-center gap-2.5 px-2 py-2 text-left">
                  <Avatar name={name || "You"} size={32} />
                  <span className="grid min-w-0 flex-1 leading-tight">
                    <span className="truncate text-[13px] font-medium text-ink">{label}</span>
                    <span className="truncate text-[12px] text-mute">{subtitle}</span>
                  </span>
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="h-11 rounded-md text-[13px] md:h-8" render={<Link href={`/onboarding?next=${encodeURIComponent(path)}`} />}>
              <UserRound />
              Profile
            </DropdownMenuItem>
            <DropdownMenuItem className="h-11 rounded-md text-[13px] md:h-8" onClick={onSignOut}>
              <LogOut />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

function NavLinksLive({ path, counts }: { path: string; counts: { all: number; needsYou: number } }) {
  const params = useSearchParams()
  const requested = path === "/inbox" ? params.get("view") : null
  const view: InboxViewId = requested === "asks" || requested === "stan" ? requested : "intros"
  return <NavLinks path={path} view={view} counts={counts} />
}

function NavLinks({
  path,
  view,
  counts,
}: {
  path: string
  view: InboxViewId
  counts: { all: number; needsYou: number }
}) {
  return <>
    <SidebarGroup className="py-0">
      <SidebarMenu className="gap-px">
        <NavItem href="/network" label="Network" icon={Waypoints} selected={path === "/network"} />
        <NavItem href="/inbox?view=stan" label="Ask StanOS" icon={Sparkles} selected={path === "/inbox" && view === "stan"} />
        <NavItem href="/inbox" label="Intros" icon={Inbox} selected={path === "/inbox" && view === "intros"} />
        <NavItem href="/inbox?view=asks" label="Needs you" icon={BellDot} count={counts.needsYou || undefined} selected={path === "/inbox" && view === "asks"} />
      </SidebarMenu>
    </SidebarGroup>
    <SidebarGroup className="pt-5 pb-0">
      <p className="nav-label group-data-[collapsible=icon]:hidden">Network</p>
      <SidebarMenu className="gap-px">
        <NavItem href="/people" label="People" icon={Users} selected={path === "/people" || path.startsWith("/people/") || path === "/graph"} />
        <NavItem href="/connect" label="Connect" icon={Link2} selected={path === "/connect" || path.startsWith("/connect/")} />
        <NavItem href="/you" label="About you" icon={UserRound} selected={path === "/you"} />
      </SidebarMenu>
    </SidebarGroup>
  </>
}

function NavItem({
  href,
  label,
  icon: Icon,
  count,
  selected,
}: {
  href: string
  label: string
  icon: LucideIcon
  count?: number
  selected: boolean
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton isActive={selected} tooltip={label} className="nav-item" render={<Link href={href} aria-current={selected ? "page" : undefined} />}>
        <Icon />
        <span>{label}</span>
      </SidebarMenuButton>
      {count !== undefined ? <SidebarMenuBadge aria-label={`${count} need you`}>{count}</SidebarMenuBadge> : null}
    </SidebarMenuItem>
  )
}
