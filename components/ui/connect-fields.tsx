"use client"

import { CircleAlert, FileUp } from "lucide-react"
import { useEffect, useRef, useState, type ReactNode } from "react"

export function FormError({ children }: { children?: string }) {
  if (!children) return null
  return <p role="alert" className="field-error"><CircleAlert aria-hidden />{children}</p>
}

/** Disables itself and shows progress while the form is posting, so a slow upload isn't submitted twice. */
export function SubmitButton({ children, pending: pendingLabel }: { children: ReactNode; pending: string }) {
  // These forms post to a URL, not a server action, so useFormStatus never reports pending; watch the submit event instead.
  const button = useRef<HTMLButtonElement>(null)
  const [pending, setPending] = useState(false)
  useEffect(() => {
    const form = button.current?.form
    if (!form) return
    const onSubmit = (event: Event) => { if (!event.defaultPrevented) setPending(true) }
    // Coming back through the back/forward cache restores the page as it was, still "submitting".
    const onShow = () => setPending(false)
    form.addEventListener("submit", onSubmit)
    window.addEventListener("pageshow", onShow)
    return () => { form.removeEventListener("submit", onSubmit); window.removeEventListener("pageshow", onShow) }
  }, [])
  return (
    <button ref={button} type="submit" disabled={pending} className="btn btn-primary w-full" style={{ height: 36 }}>
      {pending ? <><span className="spinner" aria-hidden />{pendingLabel}</> : children}
    </button>
  )
}

const MAX_BYTES = 20 * 1024 * 1024

export function FilePicker({ name, accept }: { name: string; accept?: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const tooBig = Boolean(file && file.size > MAX_BYTES)

  function take(next: File | null) {
    setFile(next)
    if (input.current) input.current.setCustomValidity(next && next.size > MAX_BYTES ? "That file is larger than 20MB." : "")
  }

  return (
    <div>
      <label
        className="dropzone"
        data-dragging={dragging}
        onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          const dropped = event.dataTransfer.files[0]
          if (!dropped || !input.current) return
          const transfer = new DataTransfer()
          transfer.items.add(dropped)
          input.current.files = transfer.files
          take(dropped)
        }}
      >
        <FileUp aria-hidden />
        {file ? <><strong>{file.name}</strong><span>{formatSize(file.size)}{tooBig ? " · over the 20MB limit" : ""}</span></> : <><strong>Choose a file</strong><span>or drop it here</span></>}
        <input ref={input} name={name} type="file" required accept={accept} className="sr-only" onChange={(event) => take(event.target.files?.[0] ?? null)} />
      </label>
      {tooBig ? <p role="alert" className="mt-2 text-[12px] text-[#b3321f]">That file is larger than 20MB. Choose a smaller export.</p> : null}
    </div>
  )
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
