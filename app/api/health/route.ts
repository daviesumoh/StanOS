import { health } from "@/lib/health"

export const dynamic = "force-dynamic"

/** Flags and counts only (lib/health.ts); safe to open in a browser. */
export function GET() {
  return Response.json(health())
}
