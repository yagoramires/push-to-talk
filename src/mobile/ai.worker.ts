/// <reference lib="webworker" />
// Whisper and wav2vec2 off the UI thread. Models live in the Cache API; the ORT wasm ships in the APK.
import { env } from '@huggingface/transformers'
import { downloadHfModel } from '../shared/ai/download'
import { createPronScorer } from '../shared/ai/pronunciation'
import { cleanTranscript, loadWhisper, type Loaded } from '../shared/ai/whisper'
import { PRON_MODEL, STT_BASE } from '../shared/models'
import type { AiRequest } from './ai-client'
import { medianRtf } from './tier'

const scope = self as unknown as DedicatedWorkerGlobalScope
// main.log lives on the main thread: forward worker logs there (strings and stacks only).
// Never log transcripts or audio in this file.
for (const level of ['info', 'warn', 'error'] as const) {
  const original = console[level].bind(console)
  console[level] = (...args: unknown[]) => {
    original(...args)
    const show = (a: unknown): string =>
      a instanceof Error ? (a.stack ?? a.message) : typeof a === 'string' ? a : String(a)
    scope.postMessage({ log: { level, args: args.map(show) } })
  }
}

env.allowLocalModels = false
env.useBrowserCache = true
// Absolute: ORT imports its .mjs relative to its own chunk in assets/, not to the page.
env.backends.onnx.wasm!.wasmPaths = new URL('/ort/', self.location.href).href

const HF = (repo: string, file: string): string =>
  `https://huggingface.co/${repo}/resolve/main/${file}`
// The last file each download writes: its presence means the model is complete.
const MARKER: Record<string, string> = {
  [STT_BASE]: HF(STT_BASE, 'onnx/decoder_model_merged_quantized.onnx'),
  [PRON_MODEL]: HF(PRON_MODEL, 'vocab.json')
}

const cache = (): Promise<Cache> => caches.open(env.cacheKey)

/** transformers.js never fetches vocab.json (no tokenizer.json in this repo), so we cache it ourselves. */
async function vocab(download: boolean): Promise<Record<string, number>> {
  const c = await cache()
  let res = await c.match(MARKER[PRON_MODEL])
  if (!res && download) {
    const r = await fetch(MARKER[PRON_MODEL])
    if (!r.ok) throw new Error(`vocab.json: HTTP ${r.status}`)
    await c.put(MARKER[PRON_MODEL], r)
    res = await c.match(MARKER[PRON_MODEL])
  }
  if (!res) throw new Error('vocab.json não está no cache')
  return res.json()
}

let whisper: Promise<Loaded> | null = null
const stt = (): Promise<Loaded> =>
  (whisper ??= loadWhisper(STT_BASE).catch((e) => {
    whisper = null // retried on the next call
    throw e
  }))

const pron = createPronScorer({
  prepare: async () => {},
  readVocab: () => vocab(false)
})

const downloadModel = (repo: string, onPct: (p: number) => void): Promise<void> =>
  downloadHfModel(repo, onPct, async () => void (await vocab(true))) // last: marks the model complete

async function handle(m: AiRequest, progress: (p: number) => void): Promise<unknown> {
  switch (m.type) {
    case 'has':
      return !!(await (await cache()).match(MARKER[m.repo]))
    case 'download':
      return downloadModel(m.repo, progress)
    case 'transcribe':
      return cleanTranscript(await (await stt()).run(m.samples, m.prompt))
    case 'score':
      return pron.score(m.samples, m.expected)
    case 'benchmark': {
      // One warm-up run (loads the model), then the median of 3: the clip is short and noisy.
      const l = await stt()
      await l.run(m.samples)
      const times: number[] = []
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now()
        await l.run(m.samples)
        times.push((performance.now() - t0) / 1000)
      }
      console.info('benchmark runs (s)', times.map((t) => t.toFixed(2)).join(' '))
      return medianRtf(times, m.samples.length / m.sampleRate)
    }
    case 'dispose': {
      const w = await whisper?.catch(() => null)
      whisper = null
      await Promise.all([w?.dispose(), pron.dispose()])
      return
    }
  }
}

scope.onmessage = async (e: MessageEvent<AiRequest & { id: number }>) => {
  const { id } = e.data
  try {
    const value = await handle(e.data, (progress) => scope.postMessage({ id, progress }))
    scope.postMessage({ id, value })
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
