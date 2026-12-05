export default function ConnectXPage() {
  const href = process.env.COMPOSIO_X_CONNECT_URL ?? "https://app.composio.dev"
  return (
    <main>
      <h1>Connect X</h1>
      <p>Open the Composio page, approve StanOS, then paste the connection id.</p>
      <p><a href={href}>Composio connect</a></p>
      <form action="/api/accounts" method="post">
        <input type="hidden" name="provider" value="x" />
        <input name="phone" placeholder="+14165550100" required />
        <input name="external_id" placeholder="connection id" required />
        <button type="submit">Save</button>
      </form>
    </main>
  )
}
