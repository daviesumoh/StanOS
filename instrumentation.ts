// Runs once when the server starts. Next compiles this for the edge runtime too (middleware.ts),
// so Node-only code is imported behind a literal NEXT_RUNTIME check, which the edge build drops.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await (await import("./instrumentation-node")).start()
}
