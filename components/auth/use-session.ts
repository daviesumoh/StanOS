"use client"

import { useEffect, useState } from "react"
import type { PublicUser } from "@/lib/auth/types"

export function useSession() {
  const [user, setUser] = useState<PublicUser | null | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    fetch("/api/auth/session")
      .then((response) => response.json())
      .then((data: { user?: PublicUser | null }) => {
        if (!cancelled) setUser(data.user ?? null)
      })
      .catch(() => {
        if (!cancelled) setUser(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  return user
}
