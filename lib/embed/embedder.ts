// Text embeddings for people search, merge candidates and name matching.
//
// localEmbedder runs a small sentence model on this machine with transformers.js: free, no key,
// ~23 MB of weights downloaded once to modelCacheDir() (STANOS_MODEL_CACHE, else
// $STANOS_DATA_DIR/models, else ~/.cache/stanos-models). It is imported lazily, so the
// Next app never loads onnxruntime unless something calls embed(). hashEmbedder is a
// deterministic bag-of-words fallback for tests and offline runs: it only knows exact words.

import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { join } from "node:path"

export interface Embedder {
  model: string
  dim: number
  /** Unit-length vectors, one per text. */
  embed(texts: string[]): Promise<Float32Array[]>
}

export const DEFAULT_MODEL = "Xenova/all-MiniLM-L6-v2"

type Extractor = (texts: string[], opts: { pooling: "mean"; normalize: boolean }) => Promise<{ data: Float32Array; dims: number[] }>

/** Where model weights are kept: on a mounted volume (Railway's /data) they survive deploys. */
export function modelCacheDir(env: Record<string, string | undefined> = process.env): string {
  if (env.STANOS_MODEL_CACHE) return env.STANOS_MODEL_CACHE
  if (env.STANOS_DATA_DIR) return join(env.STANOS_DATA_DIR, "models")
  return join(homedir(), ".cache", "stanos-models")
}

export function localEmbedder(model = DEFAULT_MODEL, cacheDir = modelCacheDir()): Embedder {
  let extractor: Promise<Extractor> | null = null
  const load = () => {
    extractor ??= (async () => {
      // A variable specifier keeps bundlers from pulling onnxruntime into the app.
      const pkg = "@huggingface/transformers"
      const t = (await import(/* webpackIgnore: true */ pkg)) as {
        env: { cacheDir: string }
        pipeline: (task: string, model: string, opts: { dtype: string }) => Promise<Extractor>
      }
      t.env.cacheDir = cacheDir
      return t.pipeline("feature-extraction", model, { dtype: "q8" })
    })()
    // A failed load (no network, bad cache) is retried on the next call, not kept forever.
    extractor.catch(() => { extractor = null })
    return extractor
  }
  return {
    model,
    dim: 384,
    async embed(texts) {
      if (texts.length === 0) return []
      const ex = await load()
      const out: Float32Array[] = []
      for (let i = 0; i < texts.length; i += 32) {
        const batch = texts.slice(i, i + 32)
        const res = await ex(batch, { pooling: "mean", normalize: true })
        const d = res.dims[res.dims.length - 1]
        for (let j = 0; j < batch.length; j++) out.push(res.data.slice(j * d, (j + 1) * d))
      }
      return out
    },
  }
}

const STOP = new Set("a an and the of in on at for to with from by is are who i me my our their".split(" "))

export function words(text: string): string[] {
  return text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w))
}

/** Feature hashing over words and a crude stem (first 5 letters). Deterministic, offline. */
export function hashEmbedder(dim = 256): Embedder {
  const slot = (s: string) => createHash("md5").update(s).digest().readUInt32LE(0)
  return {
    model: `hash-${dim}`,
    dim,
    async embed(texts) {
      return texts.map((t) => {
        const v = new Float32Array(dim)
        for (const w of words(t)) {
          for (const f of [w, `~${w.slice(0, 5)}`]) {
            const h = slot(f)
            v[h % dim] += h & 0x80000000 ? -1 : 1
          }
        }
        return normalize(v)
      })
    },
  }
}

export function normalize(v: Float32Array): Float32Array {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n)
  if (n > 0) for (let i = 0; i < v.length; i++) v[i] /= n
  return v
}

/** Cosine similarity of two unit vectors. */
export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/**
 * Memoizes vectors by text, so a person's vector is computed once per process. In-flight texts
 * are shared: concurrent callers (a search, the boot warm-up, a search that timed out) wait on
 * one computation. A failed embed is forgotten so it can be retried.
 */
export function cached(inner: Embedder): Embedder {
  const memo = new Map<string, Promise<Float32Array>>()
  return {
    model: inner.model,
    dim: inner.dim,
    async embed(texts) {
      const missing = [...new Set(texts.filter((t) => !memo.has(t)))]
      if (missing.length) {
        const run = inner.embed(missing)
        missing.forEach((t, i) => {
          const v = run.then((got) => got[i])
          memo.set(t, v)
          v.catch(() => { if (memo.get(t) === v) memo.delete(t) })
        })
      }
      return Promise.all(texts.map((t) => memo.get(t)!))
    },
  }
}

const shared = globalThis as unknown as { __stanosEmbedder?: Embedder }
/** The process-wide cached local model: tools and the boot warm-up share its vectors. */
export function sharedEmbedder(): Embedder {
  return (shared.__stanosEmbedder ??= cached(localEmbedder()))
}

/** sha256 of the embedded text: a stored vector is stale when its person's text_hash changes. */
export function textHash(text: string): string {
  return createHash("sha256").update(text).digest("hex")
}
