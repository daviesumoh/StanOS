export default function ConnectStanPage() {
  return (
    <main>
      <h1>Connect Stan</h1>
      <p>Paste the phone you texted StanOS from, and your Stan store link.</p>
      <form action="/api/accounts" method="post">
        <input type="hidden" name="provider" value="stan" />
        <input name="phone" placeholder="+14165550100" required />
        <input name="external_id" placeholder="https://stan.store/you" required />
        <button type="submit">Save</button>
      </form>
    </main>
  )
}
