export default function ExportPage() {
  return (
    <main>
      <h1>Upload an export</h1>
      <p>Instagram export, LinkedIn CSV, or contacts. Parsing is Davies's job. This page stores the file.</p>
      <form action="/api/accounts" method="post" encType="multipart/form-data">
        <input type="hidden" name="provider" value="export" />
        <input name="phone" placeholder="+14165550100" required />
        <input name="file" type="file" required />
        <button type="submit">Upload</button>
      </form>
    </main>
  )
}
