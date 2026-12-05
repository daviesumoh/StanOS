// Loads the local embedding model and times one batch. `node scripts/embed-smoke.mjs`
const t0 = Date.now()
const { localEmbedder } = await import("../lib/embed/embedder.ts")
const e = localEmbedder()
const [a, b, c] = await e.embed(["makeup artist in toronto", "beauty creator who does skincare", "indie game developer"])
const t1 = Date.now()
const dot = (x, y) => x.reduce((s, v, i) => s + v * y[i], 0)
await e.embed(Array.from({ length: 40 }, (_, i) => `person ${i} bakes sourdough and posts on tiktok`))
console.log({ dim: a.length, firstCallMs: t1 - t0, batch40Ms: Date.now() - t1, makeupVsBeauty: dot(a, b).toFixed(3), makeupVsGames: dot(a, c).toFixed(3) })
