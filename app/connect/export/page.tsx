export default async function ExportPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams
  return (
    <main>
      <h1>Upload an export</h1>
      <p>Instagram export, LinkedIn CSV, or contacts. Files are capped at 20MB. Parsing is Davies's job.</p>
      <form action="/api/accounts" method="post" encType="multipart/form-data">
        <input type="hidden" name="provider" value="export" />
        <input type="hidden" name="token" value={token ?? ""} />
        <input name="file" type="file" required />
        <button type="submit">Upload</button>
      </form>
    </main>
  )
}
