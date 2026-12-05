// Text the local StanOS agent the way an iMessage would. Requires `npm run dev`.
const from = process.argv[2]
const text = process.argv.slice(3).join(" ").trim()
if (!from || !text) {
  console.error("Usage: npm run text -- <phone-or-email> <message>")
  process.exit(1)
}

const port = process.env.PORT || "3000"

async function main() {
  let response: Response
  try {
    response = await fetch(`http://127.0.0.1:${port}/api/dev/text`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from, text }),
    })
  } catch {
    console.error(`Could not reach the local server on port ${port}. Start it with npm run dev.`)
    process.exit(1)
  }

  const body = (await response.json()) as { reply?: string; error?: string; status?: string }
  if (!response.ok) {
    console.error(body.error ?? `request failed (${response.status})`)
    process.exit(1)
  }
  console.log(body.reply || `(${body.status})`)
}

void main()
