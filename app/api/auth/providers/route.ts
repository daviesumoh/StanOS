import { enabledProviders } from "@/lib/auth/oauth"

export const dynamic = "force-dynamic"

/** Which "Continue with …" buttons to show. */
export async function GET() {
  return Response.json({ providers: enabledProviders() })
}
