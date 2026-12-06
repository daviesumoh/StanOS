// Runs once when the server starts: resume answering @StanOS's X DMs if it's connected.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { xConnected } = await import("@/lib/x/client")
    if (!xConnected()) return
    const { getStore } = await import("@/lib/db/memory")
    const { startXPolling } = await import("@/lib/x/poll")
    startXPolling(getStore())
  }
}
