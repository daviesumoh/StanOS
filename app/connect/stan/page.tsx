export default async function ConnectStanPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams
  return (
    <main>
      <h1>Connect Stan</h1>
      <p>Paste your Stan store link. This page only works from the link StanOS texted you.</p>
      <form action="/api/accounts" method="post">
        <input type="hidden" name="provider" value="stan" />
        <input type="hidden" name="token" value={token ?? ""} />
        <input name="external_id" placeholder="https://stan.store/you" required />
        <button type="submit">Save</button>
      </form>
    </main>
  )
}
